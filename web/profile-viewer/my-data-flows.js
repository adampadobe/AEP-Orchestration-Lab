(function () {
  'use strict';
  var auth, snapshot = null, scenario = null, stepIndex = 0, timer = null;
  var generation = 0, controller = null, schedulerGeneration = 0, schedulerController = null;
  var schedulerSnapshot = null, schedulerFailed = false, scheduledProfilesGeneration = 0, scheduledProfilesController = null;
  var scheduledProfilesSnapshot = null, scheduledProfilesFailed = false, zoom = 1, graphWidth = 1000, graphHeight = 600;
  var autoFit = true;
  var overview = true, subsystem = null, monitorMode = false, selectedNode = null, liveFailed = false;
  var packets = [], freshnessTimer = null;
  var systems = [
    { id: 'lab', label: 'Orchestration Lab', icon: 'M4 5h24v18H4z M10 28h12 M16 23v5', nodes: ['lab'], description: 'Create a shared identity, update attributes, or send an activity event.' },
    { id: 'snowflake', label: 'Snowflake', icon: 'M16 3v26 M5 10l22 12 M5 22l22-12 M11 7l5 4 5-4 M11 25l5-4 5 4', nodes: ['base', 'crm', 'rel', 'snowflake'], description: 'Shared recipient identity branches into industry source data and relational projections.' },
    { id: 'ingestion', label: 'AEP ingestion', icon: 'M3 8h9l5 8-5 8H3 M17 8h12 M17 24h12 M23 4l6 4-6 4 M23 20l6 4-6 4', nodes: ['http', 'edge', 'xdm-flow', 'rel-flow', 'aep'], description: 'Separate scheduled XDM and REL paths; direct HTTP and Edge bypass the warehouse.' },
    { id: 'storage', label: 'AEP storage', icon: 'M5 8c0-6 22-6 22 0s-22 6-22 0v16c0 6 22 6 22 0V8 M5 16c0 6 22 6 22 0', nodes: ['xdm-profile', 'xdm-events', 'rel-datasets', 'query', 'event'], description: 'Person, activity and relational datasets remain distinct. Query Service inspects stored data.' },
    { id: 'consumers', label: 'Consumers', icon: 'M5 5h9v9H5z M19 5h9v9h-9z M5 19h9v9H5z M19 19h9v9h-9z', nodes: ['profile', 'oc', 'activation'], description: 'Merged Profile and relational campaign readiness are separate capabilities, not equivalent proofs.' },
  ];
  var mapGroups = [
    { id: 'origin', system: 'lab', row: 2, title: 'One shared identity', role: 'Generate or update', route: 'xdm', nodes: ['lab'] },
    { id: 'warehouse', system: 'snowflake', row: 2, title: 'Source records', role: 'Shared person + activity', route: 'xdm', nodes: ['base', 'crm', 'snowflake'] },
    { id: 'projections', system: 'snowflake', row: 3, title: 'Relational layer', role: 'Linked operational records', route: 'rel', nodes: ['rel'] },
    { id: 'bypass', system: 'ingestion', row: 1, title: 'HTTP + Edge', role: 'Direct · bypasses Snowflake', route: 'direct', nodes: ['http', 'edge'] },
    { id: 'xdm-source', system: 'ingestion', row: 2, title: 'XDM source flows', role: 'Independent source schedule', route: 'xdm', nodes: ['xdm-flow', 'aep'] },
    { id: 'rel-source', system: 'ingestion', row: 3, title: 'REL CDC flows', role: 'Independent source schedule', route: 'rel', nodes: ['rel-flow'] },
    { id: 'xdm-store', system: 'storage', row: 2, title: 'Person + activity', role: 'Separate XDM datasets', route: 'xdm', nodes: ['xdm-profile', 'xdm-events', 'event'] },
    { id: 'rel-store', system: 'storage', row: 3, title: 'Relational datasets', role: 'Records, not merged Profile', route: 'rel', nodes: ['rel-datasets'] },
    { id: 'inspection', system: 'storage', row: 4, title: 'Inspect stored data', role: 'Read-only · not a flow stage', route: 'inspect', nodes: ['query'] },
    { id: 'person', system: 'consumers', row: 2, title: 'Customer Profile', role: 'Stitched identity + eligible use', route: 'xdm', nodes: ['profile', 'activation'] },
    { id: 'campaign', system: 'consumers', row: 3, title: 'Campaign layer', role: 'Readiness checked separately', route: 'rel', nodes: ['oc'] },
  ];
  var routeNames = { xdm: 'XDM', rel: 'REL', direct: 'Direct', inspect: 'Inspection' };
  var fullArchitecture = false, graphPositions = new Map(), fullGraphWidth = 1000, fullGraphHeight = 600;
  var revealedLiveNodes = new Set(['lab']), revealedRunId = null;
  var traceRun = null, tracePrefs = null, tracePendingId = null, traceBusy = false, traceDenied = false;
  var traceController = null, traceSequence = 0, tracePoll = null, traceClock = null, traceCooldownTimer = null;
  var traceWatching = false, traceWatchStarted = 0, traceMode = false;
  var traceNewRun = false;
  var traceEndpoint = '/api/architecture/my-data-flows/trace';
  var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  var svgNS = 'http://www.w3.org/2000/svg';
  function el(id) { return document.getElementById(id); }
  function text(value) { return value === null || value === undefined || value === '' ? 'Unknown / not recorded' : String(value); }
  function node(tag, value, className) {
    var result = document.createElement(tag);
    if (value !== undefined) result.textContent = text(value);
    if (className) result.className = className;
    return result;
  }
  function svg(tag, attributes) {
    var result = document.createElementNS(svgNS, tag);
    Object.keys(attributes || {}).forEach(function (key) { result.setAttribute(key, attributes[key]); });
    return result;
  }
  function list(parent, values) {
    var ul = node('ul');
    (values || []).forEach(function (value) { ul.appendChild(node('li', value)); });
    parent.appendChild(ul);
  }
  function fields(parent, pairs) {
    var dl = node('dl');
    pairs.forEach(function (pair) { dl.append(node('dt', pair[0]), node('dd', text(pair[1]))); });
    parent.appendChild(dl);
  }
  function timing(value) {
    var labels = { simulation: 'Simulation only', target: 'Timing target', configured: 'Configured schedule', schedule: 'Configured schedule', observed: 'Observed evidence', unknown: 'Unknown timing' };
    return node('span', (labels[value?.kind] || text(value?.kind || 'Unknown timing')) + ': ' + text(value?.label), 'flows-timing');
  }
  function status(message, error) {
    el('flowsStatus').textContent = message;
    el('flowsStatus').dataset.error = String(!!error);
  }
  function stop() {
    if (timer !== null) clearInterval(timer);
    timer = null;
    el('flowsPlay').textContent = 'Play simulation';
    stopPackets();
    el('flowsDiagramPanel').dataset.storyPlaying = 'false';
  }
  function closeFullscreen() {
    if (el('flowsDialog').open) el('flowsDialog').close();
    el('flowsDiagramHome').appendChild(el('flowsDiagramPanel'));
    el('flowsCloseFullscreen').hidden = true;
    el('flowsFullscreen').hidden = false;
  }
  function clear() {
    stop();
    resetTrace();
    closeFullscreen();
    schedulerGeneration += 1;
    if (schedulerController) schedulerController.abort();
    schedulerController = null;
    schedulerSnapshot = null;
    schedulerFailed = false;
    scheduledProfilesGeneration += 1;
    if (scheduledProfilesController) scheduledProfilesController.abort();
    scheduledProfilesController = null;
    scheduledProfilesSnapshot = null;
    scheduledProfilesFailed = false;
    el('flowsScheduledProfilesResults').replaceChildren();
    snapshot = null;
    scenario = null;
    stepIndex = 0;
    zoom = 1;
    autoFit = true;
    overview = true; subsystem = null; selectedNode = null; liveFailed = false;
    clearTimeout(freshnessTimer);
    fullArchitecture = false;
    revealedLiveNodes = new Set(['lab']); revealedRunId = null;
    el('flowsFocusView').setAttribute('aria-pressed', 'true');
    el('flowsFullView').setAttribute('aria-pressed', 'false');
    el('flowsRevealStatus').textContent = '';
    el('flowsResults').hidden = true;
    ['flowsReferenceTitle', 'flowsSummary', 'flowsAsOf', 'flowsGraph', 'flowsInspect', 'flowsEdges',
      'flowsScenarios', 'flowsScenarioDescription', 'flowsStep', 'flowsTimeline', 'flowsProgress',
      'flowsIndustries', 'flowsLiveStatus', 'flowsLiveResults', 'flowsEvidence', 'flowsNotes', 'flowsMotionNote',
      'flowsOverview', 'flowsMobileStages', 'flowsMonitorSummary', 'flowsScheduleResults', 'flowsSubsystemName'].forEach(function (id) { el(id).replaceChildren(); });
    el('flowsScheduleStatus').textContent = 'No scheduler read requested. Refresh is owner-only and on demand.';
    el('flowsSchedule').disabled = el('flowsHealthRefresh').disabled = false;
    el('flowsHealthBar').dataset.busy = 'false';
    renderHealthBar();
    el('flowsScheduledProfilesStatus').textContent = 'No scheduled profiles read. Choose a day and read explicitly.';
    el('flowsScheduledProfilesRead').disabled = false;
    el('flowsGraph').dataset.expanded = 'false';
    el('flowsExpand').setAttribute('aria-expanded', 'false');
    el('flowsExpand').textContent = 'Expand diagram';
    el('flowsZoom').textContent = '100%';
  }
  function allowed(user) { return !!user && !user.isAnonymous && user.email?.toLowerCase() === 'apalmer@adobe.com'; }
  function current(user, epoch) {
    return generation === epoch && auth.currentUser === user && allowed(auth.currentUser);
  }
  function showDetails(visible) {
    var details = el('flowsDetails'), button = el('flowsToggleDetails');
    if (!visible && details.contains(document.activeElement)) button.focus();
    el('flowsDiagramPanel').dataset.detailsOpen = String(visible);
    details.inert = !visible;
    details.setAttribute('aria-hidden', String(!visible));
    button.setAttribute('aria-expanded', String(visible));
    button.textContent = visible ? 'Hide details' : 'Show details';
  }
  function inspect(value) {
    showDetails(true);
    selectedNode = value.id;
    el('flowsInspect').replaceChildren(node('h3', value.label), node('p', value.description), timing(value.timing));
    if (traceMode) {
      var stages = (traceRun?.stages || []).filter(function (stage) { return stage.nodeIds?.includes(value.id); });
      if (!stages.length) el('flowsInspect').appendChild(node('p', 'Not checked by this live trace.'));
      stages.forEach(function (stage) { el('flowsInspect').appendChild(stageDetails(stage)); });
    }
    if (monitorMode) {
      var observations = (snapshot?.live?.flows || []).filter(function (flow) { return flow.nodeIds?.includes(value.id); });
      el('flowsInspect').appendChild(node('p', observations.length ? 'Reviewed flow observations; these do not verify a person or row.' : 'No reviewed observation is associated with this component.'));
      observations.forEach(function (flow) {
        fields(el('flowsInspect'), [['Flow', flow.name], ['Flow ID', flow.id], ['Latest run', flow.lastRun?.id], ['Observation', flowState(flow).label]]);
      });
      renderLive(snapshot?.live);
    }
    var connections = (snapshot?.reference.edges || []).filter(function (edge) { return edge.from === value.id || edge.to === value.id; });
    if (connections.length) {
      el('flowsInspect').appendChild(node('h4', 'Connected components'));
      var links = node('ul', undefined, 'flows-connected-list');
      connections.forEach(function (edge) {
        var upstream = edge.to === value.id;
        var adjacent = snapshot.reference.nodes.find(function (item) { return item.id === (upstream ? edge.from : edge.to); });
        if (!adjacent) return;
        var button = node('button', (upstream ? 'From ' : 'To ') + adjacent.label);
        button.type = 'button';
        button.addEventListener('click', function () { inspect(adjacent); });
        var item = node('li');
        item.append(button, node('small', edge.label));
        links.appendChild(item);
      });
      el('flowsInspect').appendChild(links);
    }
    paintTraceNodes();
  }
  function applyZoom(value, fitting) {
    var viewport = el('flowsGraph');
    var centeredSpace = Math.max(0, (viewport.clientWidth - Math.ceil(graphWidth * zoom)) / 2);
    var centerX = (viewport.scrollLeft + viewport.clientWidth / 2 - centeredSpace) / zoom;
    var centerY = (viewport.scrollTop + viewport.clientHeight / 2) / zoom;
    autoFit = !!fitting;
    zoom = Math.max(.1, Math.min(3, value));
    var graph = el('flowsGraph').querySelector('svg');
    if (graph) { graph.style.width = Math.ceil(graphWidth * zoom) + 'px'; graph.style.height = Math.ceil(graphHeight * zoom) + 'px'; }
    el('flowsZoom').textContent = Math.round(zoom * 100) + '%';
    el('flowsZoomOut').disabled = zoom <= .10001;
    el('flowsZoomIn').disabled = zoom >= 2.99999;
    viewport.scrollLeft = fitting ? 0 : centerX * zoom - viewport.clientWidth / 2;
    viewport.scrollTop = fitting ? 0 : centerY * zoom - viewport.clientHeight / 2;
  }
  function fit() {
    if (!snapshot) return;
    var viewport = el('flowsGraph');
    if (overview || !viewport.clientWidth || !viewport.clientHeight) return;
    applyZoom(Math.min(1.25, (viewport.clientWidth - 2) / graphWidth, (viewport.clientHeight - 2) / graphHeight), true);
  }
  function groupNodes(system) {
    return (snapshot?.reference.nodes || []).filter(function (value) { return system.nodes.includes(value.id); });
  }
  function icon(system) {
    var image = svg('svg', { viewBox: '0 0 32 32', class: 'flows-system-icon', 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    image.appendChild(svg('path', { d: system.icon }));
    return image;
  }
  function inspectSystem(system, detail) {
    showDetails(true);
    selectedNode = null;
    el('flowsInspect').replaceChildren(node('h3', system.label), node('p', system.description));
    groupNodes(system).forEach(function (value) {
      var button = node('button', value.label); button.type = 'button';
      button.addEventListener('click', function () { inspect(value); });
      el('flowsInspect').appendChild(button);
    });
    var explanation = system.id === 'storage' ? 'Query Service is inspection, not a required processing stage. REL datasets do not automatically feed merged Profile.'
      : system.id === 'ingestion' ? 'A 15-minute configured schedule is not an availability SLA. HTTP and Edge are separate direct routes.'
        : 'Select a component for its role, timing and available evidence.';
    el('flowsInspect').appendChild(node('p', explanation, 'flows-muted'));
    if (detail) { subsystem = system.id; overview = false; fullArchitecture = true; autoFit = true; updateView(); }
    else updateOverview();
    if (monitorMode) renderLive(snapshot?.live);
  }
  function renderOverview() {
    var board = node('div', undefined, 'flows-map-board');
    var paths = svg('svg', { class: 'flows-map-links', 'aria-hidden': 'true' });
    var defs = svg('defs'), marker = svg('marker', { id: 'flowsMapArrow', viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '6', markerHeight: '6', orient: 'auto-start-reverse' });
    marker.appendChild(svg('path', { d: 'M 0 0 L 10 5 L 0 10 z', class: 'flows-arrow' }));
    defs.appendChild(marker); paths.appendChild(defs); board.appendChild(paths);
    var container = node('div', undefined, 'flows-overview-systems');
    systems.forEach(function (system) {
      var values = groupNodes(system);
      if (!values.length) return;
      var region = node('section', undefined, 'flows-system'); region.dataset.system = system.id;
      var title = node('h3'), name = node('span');
      name.append(icon(system), document.createTextNode(system.label));
      var open = node('button', undefined, 'flows-system-open'); open.type = 'button';
      open.setAttribute('aria-label', 'Explore ' + system.label);
      open.append(name, node('span', 'Explore →'));
      open.addEventListener('click', function () { inspectSystem(system, true); });
      title.appendChild(open); region.appendChild(title);
      var cards = node('div', undefined, 'flows-system-nodes');
      mapGroups.filter(function (group) { return group.system === system.id; }).forEach(function (group) {
        var members = values.filter(function (value) { return group.nodes.includes(value.id); });
        if (!members.length) return;
        var card = node('article', undefined, 'flows-map-card');
        card.dataset.group = group.id; card.dataset.route = group.route;
        card.style.gridRow = group.row;
        card.append(node('span', routeNames[group.route], 'flows-map-kind'), node('h4', group.title), node('p', group.role));
        var memberList = node('div', undefined, 'flows-map-members');
        members.forEach(function (value) {
          var button = node('button', value.label);
          button.type = 'button'; button.dataset.component = value.id;
          button.title = value.label;
          button.addEventListener('click', function () { inspect(value); });
          memberList.appendChild(button);
        });
        card.append(memberList, node('span', 'Reference only', 'flows-map-state'));
        cards.appendChild(card);
      });
      region.appendChild(cards); container.appendChild(region);
      var li = node('li'), button = node('button', system.label); button.type = 'button';
      button.appendChild(node('span', system.description));
      button.appendChild(node('span', undefined, 'flows-mobile-observation'));
      button.addEventListener('click', function () {
        inspectSystem(system, false); el('flowsInspect').tabIndex = -1; el('flowsInspect').focus();
      });
      li.appendChild(button); li.dataset.system = system.id; el('flowsMobileStages').appendChild(li);
    });
    board.appendChild(container); el('flowsOverview').appendChild(board);
  }
  function drawOverviewLinks() {
    var board = el('flowsOverview').querySelector('.flows-map-board');
    if (!snapshot || !board || !board.offsetWidth || !board.offsetHeight) return;
    for (var row = 1; row <= 4; row++) {
      var height = Math.max.apply(null, mapGroups.filter(function (group) { return group.row === row; }).map(function (group) {
        return board.querySelector('[data-group="' + group.id + '"]')?.offsetHeight || 0;
      }));
      board.style.setProperty('--flows-row-' + row, height + 'px');
    }
    var root = board.querySelector('.flows-map-links'), bounds = board.getBoundingClientRect(), boxes = new Map(), membership = new Map();
    root.querySelectorAll('g').forEach(function (group) { group.remove(); });
    root.setAttribute('viewBox', '0 0 ' + board.offsetWidth + ' ' + board.offsetHeight);
    mapGroups.forEach(function (group) {
      var card = board.querySelector('[data-group="' + group.id + '"]');
      if (!card) return;
      var rect = card.getBoundingClientRect();
      boxes.set(group.id, { x: rect.left - bounds.left, y: rect.top - bounds.top, width: rect.width, height: rect.height });
      group.nodes.forEach(function (id) { membership.set(id, group.id); });
    });
    var connections = new Map();
    snapshot.reference.edges.forEach(function (edge) {
      var from = membership.get(edge.from), to = membership.get(edge.to), route = edgeRoute(edge);
      if (!from || !to || from === to) return;
      var key = from + ':' + to + ':' + route;
      if (!connections.has(key)) connections.set(key, { from: from, to: to, route: route, edges: [] });
      connections.get(key).edges.push(edge);
    });
    connections.forEach(function (connection) {
      var group = svg('g', { class: 'flows-map-connection' });
      group.dataset.fromGroup = connection.from; group.dataset.toGroup = connection.to; group.dataset.route = connection.route;
      var path = svg('path', { d: connectionPath(boxes.get(connection.from), boxes.get(connection.to), boxes).path, 'marker-end': 'url(#flowsMapArrow)' });
      var title = svg('title');
      title.textContent = connection.edges.map(function (edge) { return edge.label; }).join(' · ');
      path.appendChild(title); group.appendChild(path); root.appendChild(group);
    });
    updateOverview();
  }
  function updateView() {
    el('flowsDiagramPanel').dataset.overview = String(overview);
    el('flowsOverview').hidden = !overview;
    el('flowsGraph').hidden = overview;
    el('flowsZoomControls').hidden = overview;
    el('flowsExpand').hidden = overview;
    el('flowsOverviewView').setAttribute('aria-pressed', String(overview));
    el('flowsFocusView').setAttribute('aria-pressed', String(!overview && !fullArchitecture));
    el('flowsFullView').setAttribute('aria-pressed', String(!overview && fullArchitecture && !subsystem));
    el('flowsSubsystemName').textContent = subsystem ? 'Detail: ' + systems.find(function (s) { return s.id === subsystem; }).label : '';
    paintTraceNodes();
  }
  function updateOverview() {
    var active = scenario?.steps?.[stepIndex]?.nodeIds || [];
    systems.forEach(function (system) {
      var ids = groupNodes(system).map(function (value) { return value.id; });
      var card = el('flowsOverview').querySelector('[data-system="' + system.id + '"]');
      if (!card) return;
      card.dataset.active = String(!traceMode && !monitorMode && ids.some(function (id) { return active.includes(id); }));
      card.dataset.selected = String(ids.includes(selectedNode));
      var label = '';
      if (monitorMode) {
        var observed = (snapshot?.live?.flows || []).filter(function (flow) { return flow.nodeIds?.some(function (id) { return ids.includes(id); }); });
        label = observed.length ? observed.length + ' reviewed observations · ' + observed.filter(function (flow) { return flowState(flow).state === 'failed'; }).length + ' need attention' : 'No associated run observation';
      } else if (traceMode) {
        var stages = (traceRun?.stages || []).filter(function (stage) { return stage.nodeIds?.some(function (id) { return ids.includes(id); }); });
        label = stages.length ? stages.map(function (stage) { return stage.label + ': ' + stageLabel(stage); }).join(' · ') : 'Not checked';
      }
      var mobile = el('flowsMobileStages').querySelector('[data-system="' + system.id + '"]');
      if (mobile) {
        mobile.dataset.active = card.dataset.active;
        mobile.querySelector('.flows-mobile-observation').textContent = label;
      }
    });
    var pathIds = new Set((scenario?.steps || []).flatMap(function (step) { return step.nodeIds || []; }));
    var neighbours = new Set(selectedNode ? [selectedNode] : []);
    (snapshot?.reference.edges || []).forEach(function (edge) {
      if (edge.from === selectedNode) neighbours.add(edge.to);
      if (edge.to === selectedNode) neighbours.add(edge.from);
    });
    mapGroups.forEach(function (group) {
      var card = el('flowsOverview').querySelector('[data-group="' + group.id + '"]');
      if (!card) return;
      card.dataset.active = String(!monitorMode && !traceMode && group.nodes.some(function (id) { return active.includes(id); }));
      card.dataset.selected = String(group.nodes.includes(selectedNode));
      card.dataset.context = String(selectedNode ? !group.nodes.some(function (id) { return neighbours.has(id); })
        : !monitorMode && !traceMode && !group.nodes.some(function (id) { return pathIds.has(id); }));
      card.querySelectorAll('[data-component]').forEach(function (button) { button.setAttribute('aria-pressed', String(button.dataset.component === selectedNode)); });
      var state = card.querySelector('.flows-map-state'), label = 'Reference only', tone = 'idle';
      if (monitorMode) {
        var observations = (snapshot?.live?.flows || []).filter(function (flow) { return flow.nodeIds?.some(function (id) { return group.nodes.includes(id); }); });
        var problems = observations.filter(function (flow) { return flowState(flow).state === 'failed'; }).length;
        var unknown = observations.filter(function (flow) { return flowState(flow).state === 'unknown'; }).length;
        var zero = observations.filter(function (flow) { return flowState(flow).state === 'zero'; }).length;
        label = problems ? problems + ' need attention' : unknown ? unknown + ' unknown / unavailable'
          : zero ? zero + ' zero-input successes' : observations.length ? observations.length + ' run observations' : 'Not checked';
        tone = problems ? 'bad' : unknown ? 'muted' : 'idle';
        if (snapshot?.live && liveStale()) { label = 'Stale · ' + label; tone = 'warn'; }
      } else if (traceMode) {
        var stages = (traceRun?.stages || []).filter(function (stage) { return stage.nodeIds?.some(function (id) { return group.nodes.includes(id); }); });
        label = stages.length ? stages.map(stageLabel).filter(function (value, index, values) { return values.indexOf(value) === index; }).join(' · ') : 'Not checked';
        tone = stages.some(function (stage) { return stage.state === 'failed'; }) ? 'bad'
          : stages.some(function (stage) { return stage.verification === 'manual' || ['waiting', 'unavailable'].includes(stage.state); }) ? 'warn'
            : stages.length && stages.every(function (stage) { return stage.state === 'verified'; }) ? 'good' : 'idle';
      } else if (card.dataset.active === 'true') label = 'Current story step';
      state.textContent = label; state.dataset.tone = tone;
    });
    el('flowsOverview').querySelectorAll('.flows-map-connection').forEach(function (connection) {
      var from = mapGroups.find(function (group) { return group.id === connection.dataset.fromGroup; });
      var to = mapGroups.find(function (group) { return group.id === connection.dataset.toGroup; });
      var edges = (snapshot?.reference.edges || []).filter(function (edge) { return from.nodes.includes(edge.from) && to.nodes.includes(edge.to) && edgeRoute(edge) === connection.dataset.route; });
      connection.dataset.active = String(!monitorMode && !traceMode && edges.some(function (edge) { return active.includes(edge.to) && pathIds.has(edge.from); }));
      connection.dataset.context = String(selectedNode ? !edges.some(function (edge) { return edge.from === selectedNode || edge.to === selectedNode; })
        : !monitorMode && !traceMode && !edges.some(function (edge) { return pathIds.has(edge.from) && pathIds.has(edge.to); }));
    });
  }
  function liveStale() {
    var observed = Date.parse(snapshot?.live?.fetchedAt);
    return liveFailed || !Number.isFinite(observed) || Date.now() - observed > 5 * 60000;
  }
  // Route between card ports on a rectilinear grid outside padded card bounds.
  function connectionPath(from, to, boxes) {
    var forward = to.x > from.x, sameColumn = to.x === from.x;
    var start = { x: forward || sameColumn ? from.x + from.width : from.x, y: from.y + from.height / 2 };
    var end = { x: forward ? to.x : to.x + to.width, y: to.y + to.height / 2 };
    var a = { x: start.x + (forward || sameColumn ? 18 : -18), y: start.y };
    var b = { x: end.x + (forward ? -18 : 18), y: end.y };
    var obstacles = Array.from(boxes.values()).map(function (box) {
      return { x: box.x - 8, y: box.y - 8, right: box.x + box.width + 8, bottom: box.y + box.height + 8 };
    });
    var xs = [a.x, b.x], ys = [a.y, b.y];
    boxes.forEach(function (box) { xs.push(box.x - 18, box.x + box.width + 18); ys.push(box.y - 18, box.y + box.height + 18); });
    xs = Array.from(new Set(xs)).sort(function (a, b) { return a - b; });
    ys = Array.from(new Set(ys)).sort(function (a, b) { return a - b; });
    function blocked(p, q) {
      return obstacles.some(function (box) {
        return p.x === q.x ? p.x > box.x && p.x < box.right && Math.max(p.y, q.y) > box.y && Math.min(p.y, q.y) < box.bottom
          : p.y > box.y && p.y < box.bottom && Math.max(p.x, q.x) > box.x && Math.min(p.x, q.x) < box.right;
      });
    }
    var first = { x: xs.indexOf(a.x), y: ys.indexOf(a.y), direction: 'h', cost: 0, score: 0, previous: null };
    var queue = [first], costs = new Map(), result;
    while (queue.length) {
      queue.sort(function (a, b) { return b.score - a.score; });
      var current = queue.pop(), key = current.x + ':' + current.y + ':' + current.direction;
      if (costs.has(key) && costs.get(key) <= current.cost) continue;
      costs.set(key, current.cost);
      var p = { x: xs[current.x], y: ys[current.y] };
      if (p.x === b.x && p.y === b.y) { result = current; break; }
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (offset) {
        var x = current.x + offset[0], y = current.y + offset[1];
        if (x < 0 || y < 0 || x >= xs.length || y >= ys.length) return;
        var q = { x: xs[x], y: ys[y] };
        if (blocked(p, q)) return;
        var direction = offset[0] ? 'h' : 'v';
        var cost = current.cost + Math.abs(p.x - q.x) + Math.abs(p.y - q.y) + (direction === current.direction ? 0 : 24);
        queue.push({ x: x, y: y, direction: direction, cost: cost, score: cost + Math.abs(q.x - b.x) + Math.abs(q.y - b.y), previous: current });
      });
    }
    if (!result) throw new Error('Unable to route the data-flow diagram without covering a component.');
    var points = [end];
    for (var cursor = result; cursor; cursor = cursor.previous) points.push({ x: xs[cursor.x], y: ys[cursor.y] });
    points.push(start); points.reverse();
    points = points.filter(function (point, index) {
      var previous = points[index - 1], next = points[index + 1];
      return !previous || !next || !((previous.x === point.x && point.x === next.x) || (previous.y === point.y && point.y === next.y));
    });
    return { points: points, path: points.map(function (point, index) { return (index ? 'L' : 'M') + point.x + ',' + point.y; }).join(' ') };
  }
  function edgeRoute(edge) {
    if (edge.to === 'query' || edge.from === 'query') return 'inspect';
    if (['http', 'edge'].includes(edge.from) || ['http', 'edge'].includes(edge.to)) return 'direct';
    if (['rel', 'rel-flow', 'rel-datasets', 'oc'].includes(edge.to)) return 'rel';
    return 'xdm';
  }
  function stopPackets() {
    packets.forEach(function (packet) { packet.cancel(); }); packets = [];
    el('flowsGraph').querySelectorAll('.flows-packet, .flows-packet-label').forEach(function (packet) { packet.remove(); });
  }
  function animatePackets() {
    stopPackets();
    var moving = timer !== null && !traceMode && !monitorMode && !document.hidden && !reducedMotion.matches && el('flowsMotion').checked;
    el('flowsDiagramPanel').dataset.storyPlaying = String(moving);
    if (!moving || overview) return;
    var active = scenario?.steps?.[stepIndex]?.nodeIds || [];
    var visited = new Set((scenario?.steps || []).slice(0, stepIndex + 1).flatMap(function (step) { return step.nodeIds || []; }));
    var root = el('flowsGraph').querySelector('svg');
    root.querySelectorAll('.flows-edge:not(.flows-concealed)').forEach(function (path) {
      if (path.dataset.route === 'inspect' || !active.includes(path.dataset.to) || !visited.has(path.dataset.from)) return;
      var packet = svg('circle', { r: '5', class: 'flows-packet' });
      packet.dataset.route = path.dataset.route;
      var label = svg('text', { class: 'flows-packet-label', dy: '-12' });
      label.textContent = path.dataset.route === 'rel' ? 'Relational record'
        : path.dataset.from === 'edge' || path.dataset.to.includes('event') ? 'Activity event' : 'Profile attributes';
      root.append(packet, label);
      var length = path.getTotalLength(), frames = [];
      for (var i = 0; i <= 48; i++) {
        var point = path.getPointAtLength(length * i / 48);
        frames.push({ transform: 'translate(' + point.x + 'px,' + point.y + 'px)' });
      }
      [packet, label].forEach(function (element) {
        packets.push(element.animate(frames, { duration: 2200 / Number(el('flowsSpeed').value), iterations: Infinity, easing: 'linear' }));
      });
    });
  }
  function renderGraph(reference) {
    var nodes = reference.nodes || [], edges = reference.edges || [], positions = new Map();
    var ranks = new Map(), columns = new Map();
    function rank(id, visiting) {
      if (ranks.has(id)) return ranks.get(id);
      if (visiting.has(id)) return 0;
      var path = new Set(visiting); path.add(id);
      var parents = edges.filter(function (edge) { return edge.to === id && nodes.some(function (n) { return n.id === edge.from; }); });
      var value = parents.reduce(function (maximum, edge) { return Math.max(maximum, rank(edge.from, path) + 1); }, 0);
      ranks.set(id, value);
      return value;
    }
    // Derive left-to-right layers from the protected topology, preserving parallel branches.
    nodes.forEach(function (value) {
      var column = rank(value.id, new Set());
      if (!columns.has(column)) columns.set(column, []);
      columns.get(column).push(value);
    });
    var columnCount = Math.max(1, ...Array.from(columns.keys()).map(function (value) { return value + 1; }));
    var rowCount = Math.max(1, ...Array.from(columns.values()).map(function (values) { return values.length; }));
    graphWidth = (columnCount - 1) * 390 + 320;
    graphHeight = Math.max(320, rowCount * 230 + 80);
    el('flowsGraph').style.setProperty('--flows-aspect-ratio', graphWidth + ' / ' + graphHeight);
    columns.forEach(function (values, column) {
      values.forEach(function (value, index) {
        positions.set(value.id, { x: 40 + column * 390, y: 40 + (graphHeight - 80) * (index + .5) / values.length - 70 });
      });
    });
    if (nodes.some(function (value) { return value.id === 'xdm-flow'; })) {
      var geography = {
        lab: [40, 350], base: [380, 240], crm: [380, 450], rel: [380, 720],
        http: [720, 90], edge: [720, 290], 'xdm-flow': [720, 500], 'rel-flow': [720, 760],
        'xdm-profile': [1060, 160], 'xdm-events': [1060, 390], 'rel-datasets': [1060, 760], query: [1060, 980],
        profile: [1400, 240], activation: [1400, 470], oc: [1400, 760],
      };
      nodes.forEach(function (value) {
        if (geography[value.id]) positions.set(value.id, { x: geography[value.id][0], y: geography[value.id][1] });
      });
      graphWidth = 1680; graphHeight = 1160;
    }
    graphPositions = positions;
    fullGraphWidth = graphWidth; fullGraphHeight = graphHeight;
    var root = svg('svg', { viewBox: '0 0 ' + graphWidth + ' ' + graphHeight, role: 'group', 'aria-label': 'Protected reference flow diagram' });
    var defs = svg('defs'), marker = svg('marker', { id: 'flowsArrow', viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' });
    marker.appendChild(svg('path', { d: 'M 0 0 L 10 5 L 0 10 z', class: 'flows-arrow' }));
    defs.appendChild(marker);
    root.appendChild(defs);
    if (nodes.some(function (value) { return value.id === 'xdm-flow'; })) {
      systems.forEach(function (system, index) {
        root.appendChild(svg('rect', { x: 20 + index * 340, y: 15, width: 280, height: 1125, rx: 16, class: 'flows-system-boundary' }));
        var heading = svg('text', { x: 35 + index * 340, y: 47, class: 'flows-system-label' });
        heading.textContent = system.label; root.appendChild(heading);
      });
    }
    var boxes = new Map();
    positions.forEach(function (position, id) { boxes.set(id, { ...position, width: 240, height: 140 }); });
    edges.forEach(function (edge) {
      var from = positions.get(edge.from), to = positions.get(edge.to);
      if (!from || !to) return;
      var routed = connectionPath(boxes.get(edge.from), boxes.get(edge.to), boxes);
      var path = svg('path', { d: routed.path, class: 'flows-edge', 'marker-end': 'url(#flowsArrow)' });
      path.dataset.from = edge.from; path.dataset.to = edge.to;
      path.dataset.route = edgeRoute(edge);
      var title = svg('title'); title.textContent = text(edge.label); path.appendChild(title);
      root.appendChild(path);
      var fromNode = nodes.find(function (n) { return n.id === edge.from; });
      var toNode = nodes.find(function (n) { return n.id === edge.to; });
      el('flowsEdges').appendChild(node('li', text(fromNode?.label) + ' → ' + text(toNode?.label) + ': ' + text(edge.label)));
    });
    nodes.forEach(function (value) {
      var p = positions.get(value.id);
      var group = svg('g', { transform: 'translate(' + p.x + ',' + p.y + ')', class: 'flows-node', tabindex: '0', role: 'button', 'aria-label': 'Inspect ' + text(value.label), 'data-node-id': value.id });
      var visual = mapGroups.find(function (group) { return group.nodes.includes(value.id); });
      var system = systems.find(function (system) { return system.nodes.includes(value.id); });
      group.dataset.route = visual?.route || 'xdm';
      group.appendChild(svg('rect', { width: '240', height: '140', rx: value.id === 'profile' ? '22' : '12' }));
      if (system) {
        var image = svg('g', { transform: 'translate(16,12) scale(.6875)', class: 'flows-node-icon', 'aria-hidden': 'true' });
        image.appendChild(svg('path', { d: system.icon }));
        group.appendChild(image);
      }
      var kind = svg('text', { x: '48', y: '28', class: 'flows-node-kind' });
      kind.textContent = routeNames[visual?.route || 'xdm'];
      group.appendChild(kind);
      var label = svg('text', { x: '16', y: '57', class: 'flows-node-title' });
      var words = text(value.label).split(/\s+/), lines = [''];
      words.forEach(function (word) {
        if ((lines[lines.length - 1] + word).length > 24) lines.push('');
        lines[lines.length - 1] += word + ' ';
      });
      lines.slice(0, 2).forEach(function (line, i) {
        var span = svg('tspan', { x: '16', dy: i ? '21' : '0' }); span.textContent = line.trim(); label.appendChild(span);
      });
      var title = svg('title'); title.textContent = text(value.label);
      group.append(title, label);
      var role = svg('text', { x: '16', y: '103', class: 'flows-node-role' });
      role.textContent = visual?.role || 'Reference component';
      group.appendChild(role);
      var stateText = svg('text', { x: '16', y: '125', class: 'flows-node-status' });
      group.appendChild(stateText);
      group.addEventListener('click', function () { inspect(value); });
      group.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); inspect(value); }
      });
      root.appendChild(group);
    });
    el('flowsGraph').appendChild(root);
    el('flowsInspect').replaceChildren(node('h3', 'One identity. Different proofs.'),
      node('p', 'Snowflake source data branches into XDM and relational routes. Direct streaming and Edge can bypass Snowflake.'),
      node('p', 'Dataset storage, merged Profile and campaign readiness are separate checkpoints. Select a system to explore its components.'));
  }
  function showStep() {
    if (!scenario) return;
    var steps = scenario.steps || [], value = steps[stepIndex];
    el('flowsProgress').textContent = steps.length ? 'Step ' + (stepIndex + 1) + ' of ' + steps.length : 'No steps available';
    el('flowsPrevious').disabled = stepIndex <= 0;
    el('flowsNext').disabled = stepIndex >= steps.length - 1;
    el('flowsPlay').disabled = !steps.length;
    el('flowsStep').replaceChildren();
    if (value) el('flowsStep').append(node('h3', value.title), node('p', value.description), timing(value.timing));
    paintTraceNodes();
    Array.from(el('flowsTimeline').children).forEach(function (li, i) {
      if (i === stepIndex) li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
    });
    if (el('flowsFollow').checked && !overview && !reducedMotion.matches) {
      autoFit = true; revealGraph();
      var id = value?.nodeIds?.find(function (nodeId) { return graphPositions.has(nodeId); });
      var point = graphPositions.get(id), root = el('flowsGraph').querySelector('svg');
      if (point && root) {
        el('flowsGraph').scrollTo({ left: (point.x - root.viewBox.baseVal.x) * zoom - 30, top: (point.y - root.viewBox.baseVal.y) * zoom - 50, behavior: 'instant' });
      }
    }
    animatePackets();
  }
  function selectScenario(value) {
    stop();
    if (overview) selectedNode = null;
    scenario = value;
    stepIndex = 0;
    el('flowsScenarioDescription').textContent = text(value.description);
    el('flowsScenarios').querySelectorAll('button').forEach(function (button) { button.setAttribute('aria-pressed', String(button.dataset.scenarioId === value.id)); });
    el('flowsTimeline').replaceChildren();
    (value.steps || []).forEach(function (step, index) {
      var li = node('li'), button = node('button', (index + 1) + '. ' + step.title);
      button.type = 'button';
      button.setAttribute('aria-label', 'Go to step ' + (index + 1) + ': ' + text(step.title));
      button.addEventListener('click', function () { stop(); stepIndex = index; showStep(); });
      li.appendChild(button); el('flowsTimeline').appendChild(li);
    });
    showStep();
  }
  function traceMessage(message) { el('flowsTraceStatus').textContent = message; }
  function stopWatching() {
    traceWatching = false;
    clearTimeout(tracePoll); tracePoll = null;
    clearInterval(traceClock); traceClock = null;
    traceButtons();
  }
  function resetTrace() {
    traceSequence += 1;
    if (traceController) traceController.abort();
    traceController = null; traceBusy = false; traceDenied = false;
    traceRun = null; tracePrefs = null; tracePendingId = null;
    traceNewRun = false;
    clearTimeout(traceCooldownTimer); traceCooldownTimer = null;
    stopWatching();
    ['flowsTraceIdentity', 'flowsTraceStages', 'flowsTraceLimitations', 'flowsTraceElapsed'].forEach(function (id) { el(id).replaceChildren(); });
    el('flowsTraceIdentity').hidden = true;
    el('flowsTraceConfirm').checked = false;
    el('flowsTraceSettings').hidden = true;
    traceMessage('Checking profile settings…');
  }
  function setTraceMode(liveMode) {
    setMode(liveMode ? 'trace' : 'understand');
  }
  function setMode(mode) {
    stop();
    traceMode = mode === 'trace'; monitorMode = mode === 'monitor';
    if (!traceMode && traceWatching) stopWatching();
    el('flowsSimulationMode').setAttribute('aria-pressed', String(!traceMode && !monitorMode));
    el('flowsTraceMode').setAttribute('aria-pressed', String(traceMode));
    el('flowsMonitorMode').setAttribute('aria-pressed', String(monitorMode));
    el('flowsTracePanel').hidden = el('flowsTraceCheckpoints').hidden = !traceMode;
    el('flowsMonitorControls').hidden = el('flowsMonitorDiagnostics').hidden = el('flowsMonitorPanel').hidden = !monitorMode;
    el('flowsScheduleRibbon').hidden = !monitorMode;
    el('flowsSimulationPanel').hidden = traceMode || monitorMode;
    el('flowsNarration').hidden = traceMode || monitorMode;
    el('flowsGraphMode').textContent = traceMode ? 'Checkpoint evidence only - no inferred person-level transfers'
      : monitorMode ? 'On-demand observations - no automatic refresh or simulated traffic' : 'Illustrative playback - no data is being written';
    try { localStorage.setItem('aepDataFlowsTask', mode); } catch { console.warn('Data-flow task preference could not be saved.'); }
    renderLive(snapshot?.live);
    paintTraceNodes();
    if (selectedNode) {
      var selected = snapshot?.reference.nodes.find(function (value) { return value.id === selectedNode; });
      if (selected) inspect(selected);
    }
  }
  function stageLabel(stage) {
    if (stage.verification === 'manual') return 'Manual verification required';
    return ({ verified: 'Verified', not_applicable: 'Not applicable', waiting: 'Waiting', checking: 'Checking', unavailable: 'Read unavailable', failed: 'Needs attention' })[stage.state] || 'Not checked';
  }
  function paintTraceNodes() {
    var priority = { verified: 1, not_applicable: 2, waiting: 3, checking: 4, unavailable: 5, failed: 6 };
    var step = scenario?.steps?.[stepIndex];
    el('flowsGraph').querySelectorAll('[data-node-id]').forEach(function (group) {
      group.dataset.active = String(!traceMode && !monitorMode && !!step?.nodeIds?.includes(group.dataset.nodeId));
      var stages = traceMode ? (traceRun?.stages || []).filter(function (stage) { return stage.nodeIds?.includes(group.dataset.nodeId); }) : [];
      var state = stages.reduce(function (selected, stage) {
        return (priority[stage.state] || 0) > (priority[selected] || 0) ? stage.state : selected;
      }, '');
      group.dataset.liveState = state;
      var manual = stages.some(function (stage) { return stage.verification === 'manual'; });
      var observed = monitorMode ? (snapshot?.live?.flows || []).filter(function (flow) { return flow.nodeIds?.includes(group.dataset.nodeId); }) : [];
      var observation = observed.reduce(function (selected, flow) {
        var result = flowState(flow);
        return result.state === 'failed' || !selected || (selected.state !== 'failed' && result.state === 'unknown') ? result : selected;
      }, null);
      group.dataset.monitorState = observation?.state || '';
      var stateLabel = traceMode ? manual ? 'Manual verification required' : state ? stageLabel({ state }) : 'Not checked'
        : monitorMode ? observation?.label || 'No associated observation' : 'Reference only';
      group.dataset.stale = String(monitorMode && !!snapshot?.live && liveStale());
      if (group.dataset.stale === 'true') stateLabel = 'Stale · ' + stateLabel;
      group.querySelector('.flows-node-status').textContent = stateLabel;
      group.setAttribute('aria-pressed', String(group.dataset.nodeId === selectedNode));
      var label = snapshot?.reference.nodes.find(function (value) { return value.id === group.dataset.nodeId; })?.label;
      group.setAttribute('aria-label', 'Inspect ' + text(label) + (stateLabel ? ' — ' + stateLabel : ''));
    });
    revealGraph();
    updateOverview();
    if (overview) drawOverviewLinks();
  }
  function revealGraph() {
    if (!snapshot) return;
    var visible = new Set(['lab']), relevant = new Set(['lab']);
    if (monitorMode) {
      visible = new Set(snapshot.reference.nodes.map(function (value) { return value.id; }));
      relevant = new Set((snapshot.live?.flows || []).flatMap(function (flow) { return flow.nodeIds || []; }));
    } else if (traceMode) {
      var runId = traceRun?.id || tracePendingId || null;
      if (runId !== revealedRunId) {
        revealedRunId = runId; revealedLiveNodes = new Set(['lab']);
      }
      (traceRun?.stages || []).forEach(function (stage) {
        (stage.nodeIds || []).forEach(function (id) {
          relevant.add(id);
          if (stage.checkedAt || ['checking', 'verified', 'failed', 'unavailable'].includes(stage.state)) revealedLiveNodes.add(id);
        });
      });
      visible = new Set(revealedLiveNodes);
    } else {
      (scenario?.steps || []).forEach(function (step, index) {
        (step.nodeIds || []).forEach(function (id) {
          relevant.add(id);
          if (index <= stepIndex) visible.add(id);
        });
      });
    }
    if (subsystem) {
      visible = new Set(systems.find(function (system) { return system.id === subsystem; }).nodes);
      relevant = visible;
    }
    var viewport = el('flowsGraph'), root = viewport.querySelector('svg');
    if (!root) return;
    root.querySelectorAll('[data-node-id]').forEach(function (group) {
      var id = group.dataset.nodeId, concealed = (!!subsystem || !fullArchitecture) && !visible.has(id);
      group.classList.toggle('flows-concealed', concealed);
      var connected = (snapshot.reference.edges || []).some(function (edge) {
        return edge.from === selectedNode && edge.to === id || edge.to === selectedNode && edge.from === id;
      });
      group.classList.toggle('flows-context', selectedNode ? id !== selectedNode && !connected : fullArchitecture && !relevant.has(id));
      group.setAttribute('tabindex', concealed ? '-1' : '0');
      group.setAttribute('aria-hidden', String(concealed));
    });
    root.querySelectorAll('[data-from]').forEach(function (edge) {
      edge.classList.toggle('flows-concealed', (!!subsystem || !fullArchitecture) && (!visible.has(edge.dataset.from) || !visible.has(edge.dataset.to)));
      edge.classList.toggle('flows-context', selectedNode ? edge.dataset.from !== selectedNode && edge.dataset.to !== selectedNode
        : fullArchitecture && (!relevant.has(edge.dataset.from) || !relevant.has(edge.dataset.to)));
    });
    el('flowsRevealStatus').textContent = overview ? 'Connections group reference routes, not measured transfers. Select a component to follow its connections, or Explore a system for detail.'
      : subsystem ? 'Subsystem detail. Return to Overview or All components for connected context.'
      : monitorMode ? 'Reviewed flow metadata only. Unassociated systems have not been checked.'
      : fullArchitecture
      ? 'Full architecture · unrelated paths are dimmed. Playback position is preserved.'
      : (traceMode ? 'Live flow · systems appear when checks begin; waiting or unavailable is not verified arrival.'
        : 'Flow view · steps reveal the selected path; earlier steps remain visible.');
    var bounds = fullArchitecture && !subsystem ? { x: 0, y: 0, width: fullGraphWidth, height: fullGraphHeight } : null;
    if (!bounds) {
      var boxes = [];
      visible.forEach(function (id) {
        var p = graphPositions.get(id);
        if (p) boxes.push({ x: p.x, y: p.y, width: 240, height: 140 });
      });
      root.querySelectorAll('[data-from]:not(.flows-concealed)').forEach(function (edge) { boxes.push(edge.getBBox()); });
      if (!boxes.length) return;
      var left = Math.min(...boxes.map(function (box) { return box.x; })) - 40;
      var top = Math.min(...boxes.map(function (box) { return box.y; })) - 40;
      bounds = { x: left, y: top,
        width: Math.max(...boxes.map(function (box) { return box.x + box.width; })) - left + 40,
        height: Math.max(...boxes.map(function (box) { return box.y + box.height; })) - top + 40 };
    }
    var previous = root.viewBox.baseVal;
    var scrollX = viewport.scrollLeft, scrollY = viewport.scrollTop;
    var oldX = previous.x, oldY = previous.y;
    if (!autoFit) {
      var right = Math.max(bounds.x + bounds.width, previous.x + previous.width);
      var bottom = Math.max(bounds.y + bounds.height, previous.y + previous.height);
      bounds.x = Math.min(bounds.x, previous.x); bounds.y = Math.min(bounds.y, previous.y);
      bounds.width = right - bounds.x; bounds.height = bottom - bounds.y;
    }
    graphWidth = bounds.width; graphHeight = bounds.height;
    root.setAttribute('viewBox', [bounds.x, bounds.y, bounds.width, bounds.height].join(' '));
    viewport.style.setProperty('--flows-aspect-ratio', graphWidth + ' / ' + graphHeight);
    if (autoFit) fit();
    else {
      root.style.width = Math.ceil(graphWidth * zoom) + 'px'; root.style.height = Math.ceil(graphHeight * zoom) + 'px';
      viewport.scrollLeft = scrollX + (oldX - bounds.x) * zoom;
      viewport.scrollTop = scrollY + (oldY - bounds.y) * zoom;
    }
  }
  function safeLink(href) {
    try {
      var url = new URL(href, window.location.href);
      if (url.protocol !== 'https:' && url.origin !== window.location.origin) return null;
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
      return url.href;
    } catch { return null; }
  }
  function stageDetails(stage) {
    var details = node('details');
    details.appendChild(node('summary', 'Evidence and queries'));
    fields(details, [['Last checked', stage.checkedAt], ['Verified at', stage.verifiedAt]]);
    if (stage.evidence && Object.keys(stage.evidence).length) details.appendChild(node('pre', JSON.stringify(stage.evidence, null, 2)));
    if (stage.queries?.length) details.appendChild(node('p', 'Queries are inspection references, not proof of execution. Unexecuted templates and placeholders must be adapted before use; only verified readback evidence establishes arrival.', 'flows-muted'));
    (stage.queries || []).forEach(function (query) {
      var pre = node('pre', query.text), copy = node('button', 'Copy query');
      copy.type = 'button'; copy.setAttribute('aria-label', 'Copy query: ' + text(query.label));
      copy.addEventListener('click', async function () {
        try { await navigator.clipboard.writeText(pre.textContent); copy.textContent = 'Copied'; }
        catch { copy.textContent = 'Copy unavailable — select query text'; }
      });
      details.append(node('h4', query.label), pre, copy);
    });
    (stage.links || []).forEach(function (link) {
      var href = safeLink(link.href);
      if (!href) return;
      var anchor = node('a', link.label); anchor.href = href; anchor.rel = 'noopener noreferrer';
      details.appendChild(node('p')).appendChild(anchor);
    });
    return details;
  }
  function traceCommittedRun() {
    return traceRun?.state === 'watching' && (!traceRun.generation || traceRun.generation.state === 'committed');
  }
  function traceFinishedRun() {
    var createdAt = Date.parse(traceRun?.createdAt);
    return traceCommittedRun() && Number.isFinite(createdAt) && Date.now() - createdAt >= 30 * 60 * 1000;
  }
  function traceAge(ms) {
    var minutes = Math.floor(Math.max(0, ms) / 60000);
    if (minutes < 60) return minutes + 'm ' + Math.floor(Math.max(0, ms) / 1000 % 60) + 's';
    if (minutes < 48 * 60) return Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm';
    return Math.floor(minutes / 1440) + ' days';
  }
  function traceTime(value) {
    var parsed = Date.parse(value);
    return Number.isFinite(parsed) ? new Date(parsed).toLocaleString() : text(value);
  }
  function dismissedTraceRun() {
    try { return localStorage.getItem('aepDataFlowsClearedRun'); } catch { return null; }
  }
  function traceButtons() {
    var committedRun = traceCommittedRun(), finishedRun = traceFinishedRun();
    var openForNew = !traceRun || traceNewRun || (finishedRun && !traceWatching);
    var createdAt = Date.parse(traceRun?.createdAt);
    var cooldown = Number.isFinite(createdAt) ? Math.max(0, 65000 - (Date.now() - createdAt)) : 0;
    el('flowsTraceNew').hidden = !committedRun || (finishedRun && !traceNewRun && !traceWatching);
    el('flowsTraceNew').disabled = traceBusy || traceDenied || !!tracePendingId || (!traceNewRun && cooldown > 0);
    el('flowsTraceNew').textContent = traceNewRun ? 'Cancel new profile' : 'Start another profile';
    el('flowsTraceNew').title = !traceNewRun && cooldown > 0 ? 'Wait at least one minute after the last profile creation.' : '';
    clearTimeout(traceCooldownTimer); traceCooldownTimer = null;
    if (committedRun && !traceNewRun && cooldown > 0) {
      traceCooldownTimer = setTimeout(function () { traceCooldownTimer = null; traceButtons(); }, cooldown + 1);
    }
    el('flowsTraceCreate').disabled = traceBusy || traceDenied || !tracePrefs?.ready || !!tracePendingId || !openForNew || traceWatching || !el('flowsTraceConfirm').checked;
    el('flowsTraceIndustry').disabled = traceBusy || !!tracePendingId || !openForNew || traceWatching;
    el('flowsTraceConfirm').disabled = traceBusy || !!tracePendingId || !openForNew || traceDenied;
    el('flowsTraceClear').hidden = !committedRun || traceWatching || traceNewRun;
    el('flowsTraceClear').disabled = traceBusy || traceDenied || !!tracePendingId;
    el('flowsTraceCheck').disabled = traceBusy || traceDenied || (!traceRun && !tracePendingId);
    el('flowsTraceCheck').textContent = traceBusy && !tracePendingId && traceRun ? 'Checking…' : 'Check now';
    el('flowsTracePanel').setAttribute('aria-busy', String(traceBusy));
    el('flowsTraceWatch').disabled = traceDenied || traceNewRun || (!traceWatching && (traceBusy || !traceRun || !!tracePendingId));
    el('flowsTraceWatch').textContent = traceWatching ? 'Stop watching' : 'Resume watching';
  }
  function updateTraceClock() {
    var created = Date.parse(traceRun?.createdAt);
    el('flowsTraceElapsed').textContent = Number.isFinite(created)
      ? (traceFinishedRun() ? 'Previous run created ' + traceAge(Date.now() - created) + ' ago' : 'Elapsed since creation: ' + traceAge(Date.now() - created))
      : '';
  }
  function renderTrace() {
    var identity = el('flowsTraceIdentity');
    identity.replaceChildren(); identity.hidden = !traceRun;
    if (traceRun) {
      identity.appendChild(node('h3', 'This test profile'));
      identity.appendChild(node('p', traceRun.identity?.email || 'Identity is not recorded yet.'));
      var identifiers = node('details');
      identifiers.appendChild(node('summary', 'Profile and run details'));
      fields(identifiers, [['Industry', traceRun.industry], ['Sandbox', traceRun.sandbox], ['Run', traceRun.id],
        ['Created', traceRun.createdAt], ['Last receipt update', traceRun.updatedAt]]);
      if (traceRun.generation) fields(identifiers, [['Creation state', traceRun.generation.state], ['Creation detail', traceRun.generation.detail]]);
      if (traceRun.identity) fields(identifiers, Object.entries(traceRun.identity).map(function (pair) { return [pair[0], pair[1]]; }));
      identity.appendChild(identifiers);
    }
    el('flowsTraceStages').replaceChildren();
    (traceRun?.stages || []).forEach(function (stage) {
      var item = node('li', undefined, 'flows-card'); item.dataset.state = stage.state;
      item.append(node('h3', text(stage.label) + ' — ' + stageLabel(stage)), node('p', stage.detail),
        node('p', 'Last checked: ' + text(stage.checkedAt), 'flows-muted'), stageDetails(stage));
      el('flowsTraceStages').appendChild(item);
    });
    if (traceRun) {
      var manual = traceRun.stages?.some(function (stage) { return stage.verification === 'manual'; });
      el('flowsTraceStages').appendChild(node('li', manual
        ? 'Next: check the same run for new readbacks. Destination storage requires manual inspection using the unexecuted Query Service templates; a successful ingestion run is not person-level proof.'
        : 'Next: use Check now or Resume watching to inspect this identity. Start another profile only for a separate, explicitly confirmed run; it will not retry this one.', 'flows-muted'));
    }
    el('flowsTraceLimitations').replaceChildren();
    (traceRun?.limitations || []).forEach(function (limitation) { el('flowsTraceLimitations').appendChild(node('li', limitation)); });
    updateTraceClock(); paintTraceNodes(); traceButtons();
    var selected = snapshot?.reference.nodes.find(function (value) { return value.id === selectedNode; });
    if (selected) inspect(selected);
  }
  function traceComplete() {
    return traceRun?.stages?.length && traceRun.stages.every(function (stage) { return ['verified', 'not_applicable'].includes(stage.state); });
  }
  function scheduleTrace() {
    clearTimeout(tracePoll); tracePoll = null;
    if (!traceWatching) return;
    if (traceComplete() || traceRun?.state === 'needs_attention') {
      stopWatching();
      traceMessage(traceComplete() ? 'Readbacks verified. Review evidence below.' : 'This run needs attention. Review the evidence; Check now reads the same run.');
      return;
    }
    if (Date.now() - traceWatchStarted >= 30 * 60 * 1000) {
      stopWatching(); traceMessage('Watching paused after 30 minutes. Check now or resume the same run.'); return;
    }
    tracePoll = setTimeout(function () { readTrace(true); }, 30000);
  }
  function startWatching() {
    if (!traceRun || traceBusy || traceDenied) return;
    traceWatching = true; traceWatchStarted = Date.now();
    traceClock = setInterval(function () {
      updateTraceClock();
      if (Date.now() - traceWatchStarted >= 30 * 60 * 1000) scheduleTrace();
    }, 1000);
    traceButtons(); scheduleTrace();
  }
  async function traceRequest(method, requestId, refresh) {
    var user = auth.currentUser, epoch = generation, sequence = ++traceSequence;
    var requestController = traceController = new AbortController();
    var timeout = setTimeout(function () { requestController.abort(); }, 30000);
    traceBusy = true; traceButtons();
    try {
      var token = await user.getIdToken();
      if (!current(user, epoch) || sequence !== traceSequence) return null;
      var suffix = method === 'GET' && requestId ? '?runId=' + encodeURIComponent(requestId) + (refresh ? '&refresh=true' : '') : '';
      var headers = { Authorization: 'Bearer ' + token };
      if (method === 'POST') headers['Content-Type'] = 'application/json';
      var response = await fetch(traceEndpoint + suffix, {
        method, headers, credentials: 'omit', cache: 'no-store', signal: requestController.signal,
        ...(method === 'POST' ? { body: JSON.stringify({ industry: el('flowsTraceIndustry').value, requestId }) } : {}),
      });
      if (!current(user, epoch) || sequence !== traceSequence) return null;
      if (response.status === 401 || response.status === 403) {
        traceDenied = true; stopWatching();
        traceRun = null; tracePendingId = null; tracePrefs = null; traceNewRun = false; renderTrace();
        el('flowsInspect').replaceChildren();
        if (response.status === 401) el('flowsSignIn').hidden = false;
        throw new Error(response.status === 401 ? 'Sign in again to check this run.' : 'Access denied. Live tracing is restricted to the owner.');
      }
      if (!response.ok) throw new Error('Trace request failed (HTTP ' + response.status + ').');
      var data = await response.json();
      if (!current(user, epoch) || sequence !== traceSequence) return null;
      if (data.ok !== true || (data.run && (typeof data.run.id !== 'string' || data.run.sandbox !== 'apalmer' || !Array.isArray(data.run.stages)))
        || (data.run && requestId && data.run.id !== requestId)) throw new Error('Invalid trace receipt. No new creation will be attempted.');
      if (data.prefs) {
        tracePrefs = data.prefs;
        var href = safeLink(data.prefs.settingsHref || 'profile-generation.html');
        el('flowsTraceSettingsLink').href = href || 'profile-generation.html';
        el('flowsTraceSettings').hidden = data.prefs.ready === true;
      }
      if (data.run && !requestId && data.run.id === dismissedTraceRun()) data.run = null;
      if (data.run) {
        if (traceRun?.id === data.run.id && !data.run.identity && traceRun.identity) data.run.identity = traceRun.identity;
        traceRun = data.run; tracePendingId = null; traceNewRun = false;
      }
      renderTrace();
      return data;
    } catch (error) {
      if (!current(user, epoch) || sequence !== traceSequence) return null;
      stopWatching();
      traceMessage(traceDenied ? error.message : method === 'POST'
        ? 'Creation outcome is unknown. No automatic retry. Recovering the same receipt with a read…'
        : (tracePendingId ? 'Creation outcome is still unknown. No automatic retry. Check now recovers the same receipt. ' : 'Watching paused. Check now reads the same run. ') + (error.name === 'AbortError' ? 'The read timed out.' : error.message));
      return null;
    } finally {
      clearTimeout(timeout);
      if (current(user, epoch) && sequence === traceSequence) {
        traceController = null; traceBusy = false; traceButtons();
      }
    }
  }
  async function readTrace(refresh) {
    if (traceBusy || traceDenied || !allowed(auth.currentUser)) return;
    clearTimeout(tracePoll); tracePoll = null;
    if (refresh && traceRun && !tracePendingId) traceMessage('Checking Snowflake and AEP for this run… this can take up to 15 seconds.');
    var data = await traceRequest('GET', tracePendingId || traceRun?.id, refresh);
    if (!data) return;
    if (tracePendingId) traceMessage('Creation outcome is unknown. No automatic retry. Check now recovers the same receipt.');
    else if (!data.run && traceRun) {
      stopWatching();
      traceMessage('Receipt not found. Displayed evidence is from the last successful read; Check now reads the same run.');
    }
    else if (traceRun && traceFinishedRun() && !traceWatching && !traceNewRun) traceMessage((refresh ? 'Checked just now. ' : '')
      + 'Your last profile run (' + text(traceRun.identity?.email || traceRun.id) + ', created ' + traceTime(traceRun.createdAt)
      + ') is past its 30-minute watch window. Choose an industry and confirm to create a new profile; the previous evidence stays below.');
    else if (traceRun) traceMessage((refresh ? 'Checked just now · ' : 'Same run loaded · ') + text(traceRun.state).replaceAll('_', ' ') + '. Last receipt update: ' + traceTime(traceRun.updatedAt));
    else traceMessage(tracePrefs?.ready ? 'Ready. Choose an industry and confirm the one-profile write.' : 'Set up profile generation before creating a test profile.');
    scheduleTrace();
  }
  async function createTrace() {
    if (el('flowsTraceCreate').disabled || !allowed(auth.currentUser)) return;
    var creatingAnother = traceNewRun;
    stopWatching();
    traceNewRun = false;
    var epoch = generation, user = auth.currentUser;
    tracePendingId = crypto.randomUUID();
    traceRun = null; el('flowsTraceConfirm').checked = false; renderTrace();
    traceMessage(creatingAnother ? 'Creating another test profile…' : 'Creating one test profile…');
    var data = await traceRequest('POST', tracePendingId, false);
    if (!current(user, epoch) || traceDenied) return;
    if (!data || !traceRun) {
      traceMessage('Creation outcome is unknown. No automatic retry. Recovering the same receipt with a read…');
      await readTrace(false);
    }
    if (traceRun && current(user, epoch) && !traceDenied) {
      traceMessage('Creation receipt recorded. Following natural ingestion with read-only checks; arrival is not yet verified.');
      startWatching();
    }
  }
  function flowState(flow) {
    if (flow.state === 'unknown') return { state: 'unknown', label: 'Read unavailable' };
    if (flow.observationKind === 'streaming_configuration') return { state: 'configuration', label: 'Configuration only' };
    var run = flow.lastRun, state = String(run?.state || '').toLowerCase();
    if (run?.failedCount > 0 || ['failed', 'failure', 'error'].includes(state)) return { state: 'failed', label: 'Needs attention' };
    if (['success', 'succeeded', 'completed'].includes(state)) {
      if (run.readCount === 0) return { state: 'zero', label: 'Successful run · zero input' };
      return { state: 'success', label: 'Successful run · ' + (run.readCount == null ? 'input unknown' : run.readCount + ' input') };
    }
    return { state: 'unknown', label: run ? 'Run state: ' + text(run.state) : 'No run observation' };
  }
  var slotTones = {
    committed: 'good', success: 'good',
    needs_attention: 'bad', breaker_open: 'bad',
    skipped: 'warn', skipped_prewrite: 'warn', waiting_flow_health: 'warn', unavailable: 'warn',
    pending: 'pending', idle: 'pending', manual: 'pending',
  };
  function slotTone(state) { return slotTones[state] || 'muted'; }
  function committedCount(day) {
    return (Array.isArray(day?.slots) ? day.slots : []).reduce(function (total, slot) {
      return slot.state === 'committed' && Number.isInteger(slot.count) && slot.count >= 0 ? total + slot.count : total;
    }, 0);
  }
  function sortedDays(diagnostic) {
    return (Array.isArray(diagnostic?.days) ? diagnostic.days.slice() : []).sort(function (a, b) {
      return String(a.day).localeCompare(String(b.day));
    });
  }
  function clockTime(value) {
    var parsed = value ? new Date(value) : null;
    return parsed && Number.isFinite(parsed.getTime())
      ? parsed.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
      : text(value);
  }
  function hour(value) { return Number.isInteger(value) ? String(value).padStart(2, '0') : '??'; }
  function slotBar(slots, label) {
    var bar = node('span', undefined, 'flows-slot-bar');
    bar.setAttribute('role', 'img');
    var counts = {};
    (slots || []).forEach(function (slot) {
      var segment = node('span', undefined, 'flows-slot-bar__segment');
      segment.dataset.tone = slotTone(slot.state);
      segment.title = text(slot.industry) + ' · slot ' + text(slot.id) + ' · ' + text(slot.state);
      counts[slot.state] = (counts[slot.state] || 0) + 1;
      bar.appendChild(segment);
    });
    bar.setAttribute('aria-label', label + ': ' + (Object.keys(counts).map(function (state) {
      return counts[state] + ' ' + state.replace(/_/g, ' ');
    }).join(', ') || 'no slots'));
    return bar;
  }
  function sparkline(values) {
    var width = 100, height = 28, max = Math.max.apply(null, values.concat([1]));
    var chart = svg('svg', { viewBox: '0 0 ' + width + ' ' + height, class: 'flows-sparkline', 'aria-hidden': 'true', preserveAspectRatio: 'none' });
    var step = values.length > 1 ? width / (values.length - 1) : width;
    var points = values.map(function (value, index) {
      return (values.length > 1 ? index * step : width / 2).toFixed(1) + ',' + (height - 3 - (value / max) * (height - 6)).toFixed(1);
    });
    if (values.length > 1) chart.appendChild(svg('polygon', { points: '0,' + height + ' ' + points.join(' ') + ' ' + width + ',' + height, class: 'flows-sparkline__area' }));
    chart.appendChild(svg('polyline', { points: points.join(' '), class: 'flows-sparkline__line' }));
    return chart;
  }
  function healthStat(label, value, tone, detail, extra) {
    var item = node('li', undefined, 'flows-health-stat');
    item.dataset.tone = tone;
    item.append(node('span', label, 'flows-health-stat__label'), node('span', value, 'flows-health-stat__value'));
    if (detail) item.appendChild(node('span', detail, 'flows-health-stat__detail'));
    if (extra) item.appendChild(extra);
    return item;
  }
  function renderHealthBar() {
    var bar = el('flowsHealthBar'), stats = el('flowsHealthStats'), diagnostic = schedulerSnapshot;
    stats.replaceChildren();
    renderScheduleRibbon();
    bar.dataset.stale = String(!!(schedulerFailed && diagnostic));
    el('flowsHealthRefresh').textContent = diagnostic ? 'Refresh' : 'Check health';
    if (!diagnostic) {
      bar.dataset.tone = schedulerFailed ? 'bad' : 'idle';
      el('flowsHealthHeadline').textContent = schedulerFailed ? 'Health read failed · no snapshot available' : 'Not checked yet';
      el('flowsHealthObserved').textContent = 'On-demand · owner-only';
      return;
    }
    function renderScheduleRibbon() {
      var target = el('flowsScheduleRibbon');
      target.replaceChildren();
      var days = sortedDays(schedulerSnapshot), latest = days[days.length - 1];
      target.dataset.stale = String(!!(schedulerFailed && schedulerSnapshot));
      var summary = !schedulerSnapshot ? 'Not checked · read on demand'
        : schedulerSnapshot.configured !== true ? 'Not configured'
          : latest ? text(latest.day) + ' · ' + committedCount(latest) + ' source commits' : 'No reported slots';
      target.append(node('strong', 'Seed schedule'), node('span', (schedulerFailed ? 'Read failed · ' : '') + summary));
      if (latest) target.appendChild(slotBar(latest.slots, 'Reported slot outcomes, not elapsed time'));
      var inspect = node('button', 'Inspect schedule'); inspect.type = 'button';
      inspect.addEventListener('click', function () {
        el('flowsSchedule').scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'center' });
        el('flowsSchedule').focus({ preventScroll: true });
      });
      target.append(inspect, node('small', 'Source commits are not AEP arrival.'));
    }
    el('flowsHealthObserved').textContent = (schedulerFailed ? 'Stale · last good read ' : 'Observed ') + clockTime(diagnostic.observedAt);
    if (diagnostic.configured !== true) {
      bar.dataset.tone = 'idle';
      el('flowsHealthHeadline').textContent = 'No profile-seeding schedule configured';
      return;
    }
    var schedule = diagnostic.schedule || {}, dispatcher = diagnostic.dispatcher || {}, breaker = dispatcher.breaker;
    var health = diagnostic.focus?.liveFlowHealth, days = sortedDays(diagnostic), latest = days[days.length - 1];
    var latestSlots = Array.isArray(latest?.slots) ? latest.slots : [];
    var latestAttention = latestSlots.filter(function (slot) { return slotTone(slot.state) === 'bad'; }).length;
    var tone = 'good', headline = 'Scheduling healthy · seeding on plan';
    if (schedule.enabled !== true) { tone = 'idle'; headline = 'Schedule paused'; }
    if (latestAttention || health?.healthy !== true || health?.complete === false) {
      tone = 'warn';
      headline = latestAttention ? latestAttention + ' slot' + (latestAttention === 1 ? '' : 's') + ' need attention on ' + text(latest.day)
        : health?.healthy === false ? 'AEP flow health needs attention' : 'AEP flow health not confirmed';
    }
    if (breaker?.open) { tone = 'bad'; headline = 'Prewrite circuit breaker open until ' + clockTime(breaker.openUntil); }
    if (dispatcher.blocked) {
      tone = 'bad';
      headline = 'Dispatcher blocked' + (dispatcher.attention ? ' at ' + text(dispatcher.attention.day) + ' / slot ' + text(dispatcher.attention.id) : '');
    }
    bar.dataset.tone = tone;
    el('flowsHealthHeadline').textContent = headline;
    stats.append(
      healthStat('Schedule', schedule.enabled ? 'On · ' + hour(schedule.startHour) + '–' + hour(schedule.endHour) : 'Off',
        schedule.enabled ? 'good' : 'idle', text(schedule.timeZone)),
      healthStat('Dispatcher', dispatcher.blocked ? 'Blocked' : dispatcher.active ? 'Running' : 'Ready',
        dispatcher.blocked ? 'bad' : 'good', dispatcher.blocked && dispatcher.attention
          ? text(dispatcher.attention.day) + ' · slot ' + text(dispatcher.attention.id)
          : dispatcher.active ? 'Slot ' + text(dispatcher.active.id) : 'No blocking slot'),
      healthStat('Circuit breaker', breaker ? (breaker.open ? 'Open' : 'Closed') : 'Not reported',
        breaker ? (breaker.open ? 'bad' : breaker.consecutivePrewriteFailures > 0 ? 'warn' : 'good') : 'idle',
        breaker ? text(breaker.consecutivePrewriteFailures) + ' / ' + text(breaker.threshold) + ' prewrite failures' : null),
      healthStat('AEP flows', health ? (health.healthy === true ? 'Healthy' : health.healthy === false ? 'Needs attention' : 'Unknown') : 'Unknown',
        health?.healthy === true && health.complete !== false ? 'good' : health?.healthy === false ? 'bad' : 'warn',
        health ? text(health.flowCount) + ' flows · ' + (health.complete === true ? 'complete' : 'partial') : 'No focused health read'),
      healthStat('Latest day', latest ? committedCount(latest) + ' committed' : 'No plan',
        latestAttention ? 'warn' : latest ? 'good' : 'idle',
        latest ? text(latest.day) + ' · ' + text(latest.attemptedCount) + ' of ' + text(latest.plannedCount) + ' slots run' : null,
        latest ? slotBar(latestSlots, 'Slot outcomes for ' + latest.day) : null),
      healthStat(days.length === 1 ? 'Days reported' : 'Last ' + (days.length || 7) + ' days', days.reduce(function (total, day) { return total + committedCount(day); }, 0) + ' committed',
        days.length ? 'good' : 'idle', 'Snowflake source commits',
        days.length > 1 ? sparkline(days.map(committedCount)) : null)
    );
  }
  function selectScheduleDay(day) {
    var input = el('flowsScheduledProfilesDay');
    input.value = day;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    renderScheduler(schedulerSnapshot);
    el('flowsScheduledProfiles').scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
    input.focus({ preventScroll: true });
  }
  function renderScheduler(diagnostic) {
    var target = el('flowsScheduleResults');
    target.replaceChildren();
    renderHealthBar();
    if (!diagnostic) {
      target.appendChild(node('p', schedulerFailed
        ? 'No previous scheduler snapshot is available.'
        : 'No scheduler data loaded yet.', 'flows-empty'));
      return;
    }
    if (diagnostic.configured !== true) {
      target.appendChild(node('p', 'No profile-seeding schedule is configured for this owner and sandbox.', 'flows-empty'));
      return;
    }

    var dispatcher = diagnostic.dispatcher || {};
    var breaker = dispatcher.breaker;
    var focus = diagnostic.focus;
    var health = focus?.liveFlowHealth;
    var days = sortedDays(diagnostic);

    var attentionSlots = days.slice().reverse().flatMap(function (day) {
      return (day.slots || []).filter(function (slot) {
        return slot.state === 'needs_attention' || !!slot.errorCode;
      }).map(function (slot) { return { day: day.day, slot: slot }; });
    });
    if (attentionSlots.length) {
      var failures = node('section', undefined, 'flows-scheduler-failures');
      failures.appendChild(node('h4', 'Needs attention (' + attentionSlots.length + ')'));
      var cards = node('div', undefined, 'flows-attention-cards');
      attentionSlots.forEach(function (entry, index) {
        var slot = entry.slot, details = node('details', undefined, 'flows-scheduler-failure flows-attention-card');
        details.dataset.tone = slotTone(slot.state) === 'bad' ? 'bad' : 'warn';
        details.open = index === 0;
        var summary = node('summary');
        summary.append(node('span', text(slot.errorCode || slot.state), 'flows-attention-card__title'),
          node('span', entry.day + ' · ' + text(slot.industry) + ' · slot ' + text(slot.id), 'flows-attention-card__meta'));
        details.appendChild(summary);
        fields(details, [
          ['State', slot.state + (slot.reason ? ' (' + slot.reason + ')' : '')], ['Failure stage', slot.failureStage],
          ['Scheduled count', slot.count],
          ['Prepared identities', slot.preparedIdentityCount],
          ['Source / ingestion status', slot.ingestion],
          ['Failure-snapshot reasons', (slot.flowHealthAtFailure?.issues || []).map(function (issue) { return issue.code; }).join(', ') || 'None recorded'],
        ]);
        cards.appendChild(details);
      });
      failures.appendChild(cards);
      target.appendChild(failures);
    } else {
      target.appendChild(node('p', 'No slots are marked as needing attention in the displayed plans.', 'flows-empty flows-all-clear'));
    }

    if (days.length) {
      var strip = node('section', undefined, 'flows-day-strip');
      strip.appendChild(node('h4', 'Recent schedule days'));
      strip.appendChild(node('p', 'Choose a day to load it into Scheduled profiles below. Selecting a day does not read anything.', 'flows-muted'));
      var dayList = node('div', undefined, 'flows-day-strip__days');
      var selectedDay = el('flowsScheduledProfilesDay').value;
      var maxCommitted = Math.max.apply(null, days.map(committedCount).concat([1]));
      days.forEach(function (day) {
        var slots = Array.isArray(day.slots) ? day.slots : [], committed = committedCount(day);
        var issues = slots.filter(function (slot) { return slotTone(slot.state) === 'bad'; }).length;
        var button = node('button', undefined, 'flows-day');
        button.type = 'button';
        button.setAttribute('aria-pressed', String(day.day === selectedDay));
        button.dataset.tone = issues ? 'bad' : committed ? 'good' : 'idle';
        var parsed = new Date(day.day + 'T00:00:00Z');
        var weekday = Number.isFinite(parsed.getTime()) ? parsed.toLocaleDateString([], { weekday: 'short', timeZone: 'UTC' }) : '';
        var meter = node('span', undefined, 'flows-day__meter');
        var fill = node('span', undefined, 'flows-day__fill');
        fill.style.height = Math.round((committed / maxCommitted) * 100) + '%';
        meter.appendChild(fill);
        button.append(node('span', weekday + ' ' + text(day.day).slice(5), 'flows-day__date'), meter,
          node('span', committed + ' committed', 'flows-day__count'), slotBar(slots, 'Slot outcomes for ' + day.day),
          node('span', issues ? issues + ' need attention' : text(day.attemptedCount) + '/' + text(day.plannedCount) + ' slots', 'flows-day__note'));
        if (validScheduledProfileDay(day.day)) {
          button.addEventListener('click', function () { selectScheduleDay(day.day); });
        } else {
          button.disabled = true;
          button.title = 'Outside the seven-day scheduled-profile window';
        }
        dayList.appendChild(button);
      });
      strip.appendChild(dayList);
      var legend = node('p', undefined, 'flows-slot-legend');
      [['good', 'Committed'], ['pending', 'Pending'], ['warn', 'Skipped / waiting'], ['bad', 'Needs attention'], ['muted', 'Other']].forEach(function (entry) {
        var chip = node('span', entry[1], 'flows-chip'); chip.dataset.tone = entry[0]; legend.appendChild(chip);
      });
      strip.appendChild(legend);
      target.appendChild(strip);
    }

    var healthSummary = health
      ? (health.healthy === true ? 'Healthy' : health.healthy === false ? 'Needs attention' : 'Unknown')
        + ' · ' + (health.complete === true ? 'complete' : 'partial')
        + ' · ' + text(health.flowCount) + ' flows · observed ' + text(health.observedAt)
      : 'No focused live flow health was available.';
    var summary = node('div', undefined, 'flows-scheduler-summary');
    fields(summary, [
      ['Dispatcher', dispatcher.blocked
        ? 'Blocked' + (dispatcher.attention ? ' at ' + text(dispatcher.attention.day) + ' / slot ' + text(dispatcher.attention.id) : '')
        : 'Not blocked'],
      ['Prewrite circuit breaker', breaker
        ? (breaker.open ? 'Open until ' + text(breaker.openUntil) : 'Closed')
          + ' · ' + text(breaker.consecutivePrewriteFailures) + ' of ' + text(breaker.threshold) + ' consecutive prewrite failures'
        : 'Not reported'],
      ['Schedule', (diagnostic.schedule?.enabled ? 'Enabled' : 'Disabled')
        + ' · ' + text(diagnostic.schedule?.timeZone) + ' · ' + text(diagnostic.schedule?.startHour)
        + ':00–' + text(diagnostic.schedule?.endHour) + ':00'],
      ['Focused slot', focus?.slot
        ? text(focus.day) + ' / ' + text(focus.slot.industry) + ' / slot ' + text(focus.slot.id)
        : 'No focused slot'],
      ['Current AEP flow health', healthSummary],
      ['Current flow-health issues', health?.issues?.length
        ? health.issues.map(function (issue) { return issue.code; }).join(', ')
        : health ? 'None reported' : 'Unknown'],
    ]);
    target.appendChild(summary);

    var events = Array.isArray(dispatcher.recentEvents) ? dispatcher.recentEvents : [];
    if (events.length) {
      var history = node('section', undefined, 'flows-event-timeline');
      history.appendChild(node('h4', 'Recent dispatcher events (' + events.length + ', newest first)'));
      var timeline = node('ol');
      events.forEach(function (event) {
        var item = node('li');
        item.dataset.tone = ({ breaker_opened: 'bad', needs_attention: 'bad', prewrite_skipped: 'warn', breaker_reset: 'good' })[event.type] || 'muted';
        item.append(node('time', clockTime(event.at)), node('strong', text(event.type).replace(/_/g, ' ')),
          node('span', [event.day ? event.day + ' / slot ' + text(event.id) : '', event.industry || '',
            event.errorCode ? event.errorCode + (event.failureStage ? ' at ' + event.failureStage : '') : '',
            event.consecutivePrewriteFailures != null ? 'streak ' + event.consecutivePrewriteFailures : '',
            event.openUntil ? 'cooldown until ' + event.openUntil : ''].filter(Boolean).join(' · ') || 'No further detail'));
        item.querySelector('time').dateTime = event.at || '';
        timeline.appendChild(item);
      });
      history.appendChild(timeline);
      target.appendChild(history);
    }

    if (!days.length) {
      target.appendChild(node('p', 'No saved schedule-day plans were found in the recent window.', 'flows-empty'));
    } else {
      var tableDetails = node('details', undefined, 'flows-table-details');
      tableDetails.appendChild(node('summary', 'Detailed day table'));
      var wrap = node('div', undefined, 'flows-run-table-wrap'), table = node('table', undefined, 'flows-run-table');
      table.appendChild(node('caption', 'Recent schedule-day outcomes. Committed counts are source-side Snowflake commits, not AEP arrival counts.'));
      var head = node('thead'), heading = node('tr');
      ['Day', 'Slots', 'Snowflake-committed profiles', 'Committed by industry', 'Needs attention', 'Skipped', 'Pending'].forEach(function (label) {
        var th = node('th', label); th.scope = 'col'; heading.appendChild(th);
      });
      head.appendChild(heading); table.appendChild(head);
      var body = node('tbody');
      days.slice().reverse().forEach(function (day) {
        var slots = Array.isArray(day.slots) ? day.slots : [];
        var industryCounts = new Map();
        slots.forEach(function (slot) {
          if (slot.state !== 'committed' || !Number.isInteger(slot.count) || slot.count < 0) return;
          industryCounts.set(slot.industry, (industryCounts.get(slot.industry) || 0) + slot.count);
        });
        var byIndustry = Array.from(industryCounts.entries()).map(function (entry) {
          return entry[0] + ' ' + entry[1];
        }).join(', ') || 'None';
        var tr = node('tr');
        tr.append(node('td', day.day), node('td', slots.length), node('td', committedCount(day)), node('td', byIndustry),
          node('td', slots.filter(function (slot) { return slot.state === 'needs_attention'; }).length),
          node('td', slots.filter(function (slot) { return slot.state === 'skipped'; }).length),
          node('td', slots.filter(function (slot) { return slot.state === 'pending'; }).length));
        body.appendChild(tr);
      });
      table.appendChild(body); wrap.appendChild(table); tableDetails.appendChild(wrap); target.appendChild(tableDetails);
    }
    target.appendChild(node('p', 'This read does not expose saved profile identities and does not verify AEP Profile or REL storage. A healthy flow check is not a record-level delivery receipt.', 'flows-muted'));
  }
  async function loadScheduler() {
    var user = auth?.currentUser, epoch = generation;
    if (!current(user, epoch)) return;
    schedulerGeneration += 1;
    var requestId = schedulerGeneration;
    if (schedulerController) schedulerController.abort();
    var requestController = schedulerController = new AbortController();
    var timeout = setTimeout(function () { requestController.abort(); }, 30000);
    el('flowsSchedule').disabled = el('flowsHealthRefresh').disabled = true;
    el('flowsHealthBar').dataset.busy = 'true';
    el('flowsScheduleStatus').textContent = 'Reading recent schedule outcomes and live flow health…';
    try {
      var token = await user.getIdToken();
      if (schedulerGeneration !== requestId || !current(user, epoch)) return;
      var response = await fetch('/api/architecture/my-data-flows?sandbox=apalmer&scheduler=true', {
        method: 'GET', headers: { Authorization: 'Bearer ' + token }, credentials: 'omit',
        cache: 'no-store', signal: requestController.signal,
      });
      if (schedulerGeneration !== requestId || !current(user, epoch)) return;
      if ([401, 403].includes(response.status)) {
        clear(); el('flowsControls').hidden = true; el('flowsSignIn').hidden = response.status !== 401;
        status('Access denied or sign-in expired. No private observations are retained.', true); return;
      }
      if (!response.ok) throw new Error('Scheduler status read failed (HTTP ' + response.status + ').');
      var data = await response.json();
      if (schedulerGeneration !== requestId || !current(user, epoch)) return;
      if (data.ok !== true || data.sandbox !== 'apalmer' || data.scheduler?.ok !== true
        || data.scheduler.sandbox !== 'apalmer'
        || (data.scheduler.configured === true && !Array.isArray(data.scheduler.days))) {
        throw new Error('Scheduler status returned an invalid observation.');
      }
      schedulerSnapshot = data.scheduler;
      schedulerFailed = false;
      renderScheduler(schedulerSnapshot);
      el('flowsScheduleStatus').textContent = 'Owner-scoped read completed at ' + text(data.scheduler.observedAt)
        + (schedulerSnapshot.dispatcher?.blocked ? '. Dispatcher remains blocked; no recovery action was performed.' : '.');
    } catch (error) {
      if (schedulerGeneration !== requestId || !current(user, epoch)) return;
      schedulerFailed = true;
      renderScheduler(schedulerSnapshot);
      el('flowsScheduleStatus').textContent = error.name === 'AbortError'
        ? 'Scheduler read timed out. Previous evidence, if any, is retained and marked.'
        : error.message + (schedulerSnapshot ? ' Previous evidence is retained and marked.' : '');
    } finally {
      clearTimeout(timeout);
      if (schedulerGeneration === requestId && current(user, epoch)) {
        schedulerController = null;
        el('flowsSchedule').disabled = el('flowsHealthRefresh').disabled = false;
        el('flowsHealthBar').dataset.busy = 'false';
      }
    }
  }
  function riyadhDay(date) {
    var parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(date);
    var values = {};
    parts.forEach(function (part) { if (part.type !== 'literal') values[part.type] = part.value; });
    return values.year + '-' + values.month + '-' + values.day;
  }
  function scheduledProfileDayBounds() {
    var today = riyadhDay(new Date()), todayDate = new Date(today + 'T00:00:00Z');
    todayDate.setUTCDate(todayDate.getUTCDate() - 6);
    return { min: todayDate.toISOString().slice(0, 10), max: today };
  }
  function initializeScheduledProfileDay() {
    var input = el('flowsScheduledProfilesDay'), bounds = scheduledProfileDayBounds();
    input.min = bounds.min; input.max = bounds.max;
    if (!input.value) input.value = bounds.max;
  }
  function validScheduledProfileDay(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
    var parsed = new Date(value + 'T00:00:00Z');
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return false;
    var bounds = scheduledProfileDayBounds();
    return value >= bounds.min && value <= bounds.max;
  }
  function validateScheduledProfilesEnvelope(data, day, verification) {
    var envelope = data?.schedulerProfiles, profiles = envelope?.profiles;
    if (data?.ok !== true || data.sandbox !== 'apalmer' || envelope?.ok !== true
      || envelope.sandbox !== 'apalmer' || envelope.day !== day
      || typeof envelope.configured !== 'boolean' || !Array.isArray(profiles)
      || !Number.isInteger(envelope.total) || envelope.total < profiles.length
      || profiles.length > 50 || (envelope.configured === false && profiles.length !== 0)) return null;
    if (verification && (envelope.total !== 1 || profiles.length !== 1)) return null;
    for (var i = 0; i < profiles.length; i += 1) {
      var profile = profiles[i];
      if (!profile || typeof profile.slotId !== 'string' || !Number.isInteger(profile.index) || profile.index < 0
        || typeof profile.industry !== 'string' || typeof profile.state !== 'string') return null;
      if (verification && (!profile.verification || typeof profile.verification.checkedAt !== 'string')) return null;
    }
    return envelope;
  }
  function profileStateLabel(value) {
    return String(value || 'unknown').replace(/_/g, ' ');
  }
  function profileEvidenceBlock(parent, label, stage) {
    var block = node('section', undefined, 'flows-profile-stage');
    block.appendChild(node('h4', label));
    if (!stage) {
      block.appendChild(node('p', 'Not checked.'));
      parent.appendChild(block);
      return;
    }
    var statusLine = node('p', profileStateLabel(stage.state) + (stage.detail ? ' · ' + stage.detail : ''));
    statusLine.dataset.profileReadback = stage.state || 'unknown';
    block.appendChild(statusLine);
    if (stage.evidence !== undefined && stage.evidence !== null) {
      block.appendChild(node('pre', typeof stage.evidence === 'string' ? stage.evidence : JSON.stringify(stage.evidence, null, 2)));
    }
    parent.appendChild(block);
  }
  function profileVerificationDetails(profile, stale) {
    var details = node('details', undefined, 'flows-profile-evidence');
    details.appendChild(node('summary', profile.verification
      ? 'Readback checked ' + text(profile.verification.checkedAt) + ' · evidence and details'
      : 'Readback details'));
    if (stale) details.appendChild(node('p', stale, 'flows-profile-stale'));
    if (profile.verification) {
      details.appendChild(node('p', 'Checked at ' + text(profile.verification.checkedAt)));
      profileEvidenceBlock(details, 'Source readback', profile.verification.source);
      profileEvidenceBlock(details, 'Snowflake REL readback', profile.verification.rel);
      profileEvidenceBlock(details, 'AEP Profile visibility', profile.verification.aepProfile);
      profileEvidenceBlock(details, 'AEP dataset / REL storage', profile.verification.aepStorage);
      details.appendChild(node('p', 'AEP Profile visibility is not a full mapping-completeness check. A Snowflake REL read does not prove arrival in an AEP REL dataset.', 'flows-muted'));
    } else {
      profileEvidenceBlock(details, 'Source readback', null);
      profileEvidenceBlock(details, 'Snowflake REL readback', null);
      profileEvidenceBlock(details, 'AEP Profile visibility', null);
      profileEvidenceBlock(details, 'AEP dataset / REL storage', { state: 'manual', detail: 'Requires separate dataset verification.' });
    }
    parentAppendFailure(details, profile.verificationFailure);
    return details;
  }
  function parentAppendFailure(parent, failure) {
    if (!failure) return;
    parent.appendChild(node('p', failure.message + ' Failed at ' + text(failure.failedAt)
      + '. Previous readback, if shown, is stale and was not replaced.', 'flows-profile-stale'));
  }
  function renderScheduledProfiles() {
    var target = el('flowsScheduledProfilesResults');
    target.replaceChildren();
    var snapshotValue = scheduledProfilesSnapshot;
    if (!snapshotValue) {
      target.appendChild(node('p', scheduledProfilesFailed
        ? 'No scheduled-profile observation is available. The read failed.'
        : 'No scheduled profiles loaded. Use Read scheduled profiles to request a day.', 'flows-empty'));
      return;
    }
    if (scheduledProfilesFailed) {
      target.appendChild(node('p', 'The latest read failed. The saved observation below is stale and remains unchanged.', 'flows-profile-stale'));
    }
    if (el('flowsScheduledProfilesDay').value !== snapshotValue.day) {
      target.appendChild(node('p', 'Showing the saved observation for ' + snapshotValue.day + '; read the selected day to replace it.', 'flows-muted'));
    }
    var listCount = snapshotValue.configured
      ? snapshotValue.total + ' scheduled profile entr' + (snapshotValue.total === 1 ? 'y' : 'ies')
        + (snapshotValue.profiles.length < snapshotValue.total ? ' · ' + snapshotValue.profiles.length + ' shown (limit 50)' : '')
      : 'No schedule configured';
    target.appendChild(node('p', listCount + ' · observed ' + text(snapshotValue.observedAt) + ' · day ' + snapshotValue.day, 'flows-muted'));
    if (!snapshotValue.configured) {
      target.appendChild(node('p', 'No profile-seeding schedule is configured for this owner and sandbox.', 'flows-empty'));
      return;
    }
    if (!snapshotValue.profiles.length) {
      target.appendChild(node('p', 'No scheduled profiles were recorded for this day.', 'flows-empty'));
      return;
    }
    var wrap = node('div', undefined, 'flows-run-table-wrap');
    wrap.tabIndex = 0; wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-label', 'Scheduled profile results; scroll horizontally to view all columns');
    var table = node('table', undefined, 'flows-run-table');
    table.appendChild(node('caption', 'Prepared identities are not necessarily committed. Readback checks are explicit and read-only.'));
    var head = node('thead'), heading = node('tr');
    ['Slot / profile', 'Slot started', 'Industry', 'State', 'Issue', 'Email', 'ECID', 'CRM ID', 'Recipient ID', 'Source receipt', 'Source committed time', 'Source readback', 'Snowflake REL read', 'AEP Profile', 'AEP dataset / REL storage', 'Evidence', 'Action'].forEach(function (label) {
      var th = node('th', label); th.scope = 'col'; heading.appendChild(th);
    });
    head.appendChild(heading); table.appendChild(head);
    var body = node('tbody');
    snapshotValue.profiles.forEach(function (profile) {
      var row = node('tr');
      row.dataset.slotId = profile.slotId;
      row.dataset.profileIndex = String(profile.index);
      var state = node('strong', profileStateLabel(profile.state), 'flows-profile-state');
      state.dataset.state = profile.state;
      var receipt = profile.state === 'committed' ? 'Committed' : 'Not confirmed · ' + profileStateLabel(profile.state);
      var committedAt = profile.state === 'committed'
        ? (profile.sourceCommittedAt || 'Commit time not recorded')
        : 'Not committed';
      var verification = profile.verification;
      var sourceState = profile.verificationFailure && !verification ? 'Check failed' : verification?.source?.state || 'Not checked';
      var relState = profile.verificationFailure && !verification ? 'Check failed' : verification?.rel?.state || 'Not checked';
      var aepState = profile.verificationFailure && !verification ? 'Check failed' : verification?.aepProfile?.state || 'Not checked';
      var storage = verification?.aepStorage;
      var storageDetail = profileStateLabel(storage?.state || 'manual') + ' · '
        + (storage?.detail || 'Requires separate dataset verification.');
      var issueText = [profile.errorCode, profile.verificationFailure ? 'Verification recheck failed at ' + text(profile.verificationFailure.failedAt) : null]
        .filter(Boolean).join(' · ') || 'None recorded';
      row.append(node('td', profile.slotId + ' / ' + profile.index), node('td', profile.startedAt));
      row.append(node('td', profile.industry));
      var stateCell = node('td'); stateCell.appendChild(state); row.appendChild(stateCell);
      row.append(node('td', issueText), node('td', profile.email), node('td', profile.ecid),
        node('td', profile.crmId), node('td', profile.recipientId), node('td', receipt), node('td', committedAt));
      var sourceCell = node('td', (profile.verificationFailure && verification ? 'Stale · ' : '') + profileStateLabel(sourceState));
      sourceCell.dataset.profileReadback = sourceState;
      var relCell = node('td', (profile.verificationFailure && verification ? 'Stale · ' : '') + profileStateLabel(relState));
      relCell.dataset.profileReadback = relState;
      var aepCell = node('td', (profile.verificationFailure && verification ? 'Stale · ' : '') + profileStateLabel(aepState));
      aepCell.dataset.profileReadback = aepState;
      if (profile.verificationFailure && verification) {
        [sourceCell, relCell, aepCell].forEach(function (cell) { cell.dataset.stale = 'true'; });
      }
      row.append(sourceCell, relCell, aepCell, node('td', storageDetail));
      var evidenceCell = node('td');
      var staleMessage = profile.verificationFailure
        ? 'Stale verification: ' + profile.verificationFailure.message : '';
      evidenceCell.appendChild(profileVerificationDetails(profile, staleMessage));
      row.appendChild(evidenceCell);
      var actionCell = node('td'), verifyButton = node('button', 'Verify stored data', 'flows-profile-verify');
      verifyButton.type = 'button'; verifyButton.disabled = !!scheduledProfilesController;
      verifyButton.setAttribute('aria-label', 'Verify stored data for slot ' + profile.slotId + ', profile ' + profile.index);
      verifyButton.addEventListener('click', function () {
        verifyScheduledProfile(snapshotValue.day, profile.slotId, profile.index);
      });
      actionCell.appendChild(verifyButton); row.appendChild(actionCell);
      body.appendChild(row);
    });
    table.appendChild(body); wrap.appendChild(table); target.appendChild(wrap);
  }
  function scheduledProfilesDenied(statusCode) {
    clear();
    el('flowsControls').hidden = true;
    el('flowsSignIn').hidden = statusCode !== 401;
    status('Access denied or sign-in expired. No private observations are retained.', true);
  }
  async function loadScheduledProfiles() {
    var user = auth?.currentUser, epoch = generation, day = el('flowsScheduledProfilesDay').value;
    if (!current(user, epoch)) return;
    if (!validScheduledProfileDay(day)) {
      renderScheduledProfiles();
      el('flowsScheduledProfilesStatus').textContent = 'Choose a valid date from the last seven Asia/Riyadh calendar days.';
      return;
    }
    scheduledProfilesGeneration += 1;
    var requestId = scheduledProfilesGeneration;
    if (scheduledProfilesController) scheduledProfilesController.abort();
    var requestController = scheduledProfilesController = new AbortController();
    var timeout = setTimeout(function () { requestController.abort(); }, 30000);
    el('flowsScheduledProfilesRead').disabled = true;
    el('flowsScheduledProfilesStatus').textContent = 'Reading scheduled profiles for ' + day + '…';
    try {
      var token = await user.getIdToken();
      if (scheduledProfilesGeneration !== requestId || !current(user, epoch)) return;
      var query = new URLSearchParams({ sandbox: 'apalmer', scheduledProfiles: 'list', day: day });
      var response = await fetch('/api/architecture/my-data-flows?' + query.toString(), {
        method: 'GET', headers: { Authorization: 'Bearer ' + token }, credentials: 'omit',
        cache: 'no-store', signal: requestController.signal,
      });
      if (scheduledProfilesGeneration !== requestId || !current(user, epoch)) return;
      if (response.status === 401 || response.status === 403) {
        scheduledProfilesDenied(response.status); return;
      }
      if (!response.ok) throw new Error('Scheduled profiles read failed (HTTP ' + response.status + ').');
      var data = await response.json();
      if (scheduledProfilesGeneration !== requestId || !current(user, epoch)) return;
      var envelope = validateScheduledProfilesEnvelope(data, day, false);
      if (!envelope) throw new Error('Scheduled profiles returned an invalid observation.');
      scheduledProfilesSnapshot = envelope;
      scheduledProfilesSnapshot.profiles = envelope.profiles.map(function (profile) {
        return Object.assign({}, profile, { verificationFailure: null });
      });
      scheduledProfilesFailed = false;
      renderScheduledProfiles();
      el('flowsScheduledProfilesStatus').textContent = 'Owner-scoped scheduled-profile read completed for ' + day + '.';
    } catch (error) {
      if (scheduledProfilesGeneration !== requestId || !current(user, epoch)) return;
      scheduledProfilesFailed = true;
      renderScheduledProfiles();
      el('flowsScheduledProfilesStatus').textContent = error.name === 'AbortError'
        ? 'Scheduled-profile read timed out. Previous evidence, if any, is retained and marked stale.'
        : error.message + (scheduledProfilesSnapshot ? ' Previous evidence is retained and marked stale.' : '');
    } finally {
      clearTimeout(timeout);
      if (scheduledProfilesGeneration === requestId && current(user, epoch)) {
        scheduledProfilesController = null;
        el('flowsScheduledProfilesRead').disabled = false;
        renderScheduledProfiles();
      }
    }
  }
  async function verifyScheduledProfile(day, slotId, index) {
    var user = auth?.currentUser, epoch = generation;
    if (!current(user, epoch) || !scheduledProfilesSnapshot) return;
    if (!validScheduledProfileDay(day)) {
      el('flowsScheduledProfilesStatus').textContent = 'This observation is outside the supported seven-day verification window. Read a current day first.';
      return;
    }
    scheduledProfilesGeneration += 1;
    var requestId = scheduledProfilesGeneration;
    if (scheduledProfilesController) scheduledProfilesController.abort();
    var requestController = scheduledProfilesController = new AbortController();
    var timeout = setTimeout(function () { requestController.abort(); }, 30000);
    el('flowsScheduledProfilesRead').disabled = true;
    renderScheduledProfiles();
    el('flowsScheduledProfilesStatus').textContent = 'Verifying stored data for slot ' + slotId + ', profile ' + index + '…';
    try {
      var token = await user.getIdToken();
      if (scheduledProfilesGeneration !== requestId || !current(user, epoch)) return;
      var query = new URLSearchParams({
        sandbox: 'apalmer', scheduledProfiles: 'verify', day: day, slot: slotId, profile: String(index),
      });
      var response = await fetch('/api/architecture/my-data-flows?' + query.toString(), {
        method: 'GET', headers: { Authorization: 'Bearer ' + token }, credentials: 'omit',
        cache: 'no-store', signal: requestController.signal,
      });
      if (scheduledProfilesGeneration !== requestId || !current(user, epoch)) return;
      if (response.status === 401 || response.status === 403) {
        scheduledProfilesDenied(response.status); return;
      }
      if (!response.ok) throw new Error('Stored-data verification failed (HTTP ' + response.status + ').');
      var data = await response.json();
      if (scheduledProfilesGeneration !== requestId || !current(user, epoch)) return;
      var envelope = validateScheduledProfilesEnvelope(data, day, true), checked = envelope?.profiles[0];
      if (!checked || checked.slotId !== slotId || checked.index !== index) {
        throw new Error('Stored-data verification returned an invalid observation.');
      }
      var existing = scheduledProfilesSnapshot.profiles.find(function (profile) {
        return profile.slotId === slotId && profile.index === index;
      });
      if (!existing) throw new Error('The selected scheduled profile is no longer in the saved observation.');
      ['industry', 'email', 'ecid', 'crmId', 'recipientId'].forEach(function (field) {
        if (checked[field] !== existing[field]) throw new Error('Stored-data verification did not match the selected scheduled profile.');
      });
      existing.verification = checked.verification;
      existing.verificationFailure = null;
      renderScheduledProfiles();
      el('flowsScheduledProfilesStatus').textContent = 'Read-only verification completed at ' + text(checked.verification.checkedAt)
        + '. Source receipt, Snowflake REL, AEP Profile, and dataset storage remain separate evidence.';
    } catch (error) {
      if (scheduledProfilesGeneration !== requestId || !current(user, epoch)) return;
      var existing = scheduledProfilesSnapshot.profiles.find(function (profile) {
        return profile.slotId === slotId && profile.index === index;
      });
      if (existing) existing.verificationFailure = {
        message: error.name === 'AbortError' ? 'Verification timed out.' : error.message,
        failedAt: new Date().toISOString(),
      };
      renderScheduledProfiles();
      el('flowsScheduledProfilesStatus').textContent = error.name === 'AbortError'
        ? 'Verification timed out. Previous readback, if any, is retained and marked stale.'
        : error.message + ' Previous readback, if any, is retained and marked stale.';
    } finally {
      clearTimeout(timeout);
      if (scheduledProfilesGeneration === requestId && current(user, epoch)) {
        scheduledProfilesController = null;
        el('flowsScheduledProfilesRead').disabled = false;
        renderScheduledProfiles();
      }
    }
  }
  function renderLive(live) {
    var target = el('flowsLiveResults');
    target.replaceChildren();
    if (!live) {
      el('flowsLiveStatus').textContent = 'Live status has not been requested. Use “Read live AEP status” for an on-demand read; no polling is performed.';
      el('flowsMonitorSummary').textContent = liveFailed ? 'Refresh failed. No observation is available; retry explicitly.' : 'Not refreshed. No pipeline status has been read.';
      updateOverview();
      return;
    }
    var observed = Date.parse(live.fetchedAt), stale = !Number.isFinite(observed) || Date.now() - observed > 5 * 60000;
    clearTimeout(freshnessTimer);
    if (!stale) freshnessTimer = setTimeout(function () { if (snapshot) { renderLive(snapshot.live); paintTraceNodes(); } }, Math.max(1000, observed + 5 * 60000 - Date.now() + 1));
    var flows = live.flows || [], attention = flows.filter(function (flow) { return flowState(flow).state === 'failed'; }).length;
    var unknown = flows.filter(function (flow) { return flowState(flow).state === 'unknown'; }).length;
    var zero = flows.filter(function (flow) { return flowState(flow).state === 'zero'; }).length;
    el('flowsMonitorSummary').textContent = (liveFailed ? 'Refresh failed — showing previous observation. ' : '')
      + (stale ? 'Stale observation (over 5 minutes old or timestamp unavailable). ' : 'Recent observation (within 5 minutes). ')
      + (live.complete ? 'Requested reads complete. ' : 'Partial snapshot. ')
      + flows.length + ' reviewed observations · ' + attention + ' need attention · ' + unknown + ' unavailable / unknown · ' + zero + ' zero-input successes. Last observed: ' + text(live.fetchedAt);
    el('flowsLiveStatus').textContent = 'Observed snapshot: ' + text(live.fetchedAt) + '. ' + (live.complete ? 'Requested reads complete; this does not prove end-to-end arrival.' : 'Partial results; some status is unavailable.');
    list(target, live.limitations);
    var filter = el('flowsMonitorFilter').value;
    var selectedIds = selectedNode ? [selectedNode] : subsystem ? systems.find(function (system) { return system.id === subsystem; }).nodes : null;
    var filtered = flows.filter(function (flow) {
      var state = flowState(flow).state;
      return (!selectedIds || flow.nodeIds?.some(function (id) { return selectedIds.includes(id); }))
        && (filter === 'all' || filter === 'attention' && ['failed', 'unknown'].includes(state) || filter === 'zero' && state === 'zero');
    });
    el('flowsClearSelection').disabled = !selectedIds;
    var wrap = node('div', undefined, 'flows-run-table-wrap'), table = node('table', undefined, 'flows-run-table');
    table.appendChild(node('caption', 'Reviewed latest-run observations. Counts are not person-level delivery proof.'));
    var head = node('thead'), heading = node('tr');
    ['Flow / component', 'Observation', 'Input', 'Updated', 'Failed', 'Completed'].forEach(function (label) { var th = node('th', label); th.scope = 'col'; heading.appendChild(th); });
    head.appendChild(heading); table.appendChild(head);
    var body = node('tbody');
    filtered.forEach(function (flow) {
      var tr = node('tr'), state = flowState(flow), name = node('td'), select = node('button', flow.name); select.type = 'button';
      tr.dataset.state = state.state;
      var value = snapshot.reference.nodes.find(function (value) { return flow.nodeIds?.includes(value.id); });
      select.disabled = !value;
      select.addEventListener('click', function () { inspect(value); el('flowsInspect').tabIndex = -1; el('flowsInspect').focus({ preventScroll: true }); });
      name.appendChild(select); tr.append(name, node('td', state.label), node('td', text(flow.lastRun?.readCount)),
        node('td', text(flow.lastRun?.updatedCount)), node('td', text(flow.lastRun?.failedCount)), node('td', text(flow.lastRun?.completedAt)));
      body.appendChild(tr);
    });
    table.appendChild(body); wrap.appendChild(table); target.appendChild(wrap);
    if (!filtered.length) target.appendChild(node('p', 'No observations match this selection. Clear the component filter or change the status filter.', 'flows-empty'));
    filtered.forEach(function (flow) {
      var details = node('details', undefined, 'flows-card');
      details.appendChild(node('summary', text(flow.name) + ' — ' + text(flow.state)));
      fields(details, [
        ['Flow ID', flow.id], ['Source tables', (flow.sourceTables || []).join(', ')],
        ['Configured schedule', flow.schedule ? 'Frequency: ' + text(flow.schedule.frequency) + '; interval: ' + text(flow.schedule.interval) + '; backfill: ' + text(flow.schedule.backfill) : 'Unknown / not returned'],
        ['Mappings', (flow.mappings || []).map(function (m) { return text(m.id) + ' (version ' + text(m.version) + ')'; }).join(', ')],
      ]);
      (flow.datasets || []).forEach(function (dataset) {
        var card = node('div', undefined, 'flows-card'); card.appendChild(node('h3', dataset.name));
        fields(card, [['Dataset ID', dataset.id], ['Profile enabled', dataset.profileEnabled === true ? 'Yes' : dataset.profileEnabled === false ? 'No' : 'Unknown'],
          ['Schema ID', dataset.schemaId], ['Operational status', dataset.ocStatus]]);
        details.appendChild(card);
      });
      var run = flow.lastRun;
      var runCard = node('div', undefined, 'flows-card'); runCard.appendChild(node('h3', 'Observed last run'));
      if (run) {
        var started = Date.parse(run.startedAt), completed = Date.parse(run.completedAt);
        var duration = Number.isFinite(started) && Number.isFinite(completed) && completed >= started
          ? ((completed - started) / 1000).toLocaleString(undefined, { maximumFractionDigits: 3 }) + ' seconds (execution only, not end-to-end latency)'
          : 'Unknown / valid start and completion timestamps not both recorded';
        fields(runCard, [['Run ID', run.id], ['State', run.state], ['Started at', run.startedAt], ['Completed at', run.completedAt],
          ['Observed execution duration', duration], ['Read', run.readCount], ['Updated', run.updatedCount], ['Failed', run.failedCount], ['Deleted', run.deletedCount]]);
      }
      else runCard.appendChild(node('p', 'Unknown / no last run returned. This is not evidence that no run occurred.'));
      details.appendChild(runCard); target.appendChild(details);
    });
    (live.streaming || []).forEach(function (stream) {
      var card = node('div', undefined, 'flows-card'); card.appendChild(node('h3', stream.industry));
      fields(card, [['Configured', stream.configured], ['Dataset ID', stream.datasetId], ['Flow ID', stream.flowId],
        ['Profile enabled', stream.profileEnabled === true ? 'Yes' : stream.profileEnabled === false ? 'No' : 'Unknown']]);
      target.appendChild(card);
    });
    var event = node('div', undefined, 'flows-card'); event.appendChild(node('h3', 'Event status'));
    if (live.event) fields(event, [['Configured', live.event.configured], ['Datastream ID', live.event.datastreamId],
      ['Schema ID', live.event.schemaId], ['Dataset', live.event.datasetName]]);
    else event.appendChild(node('p', 'Unknown / event status not returned.'));
    target.appendChild(event);
    target.appendChild(node('p', 'Configured schedules, observed run counters and timing targets are different evidence. A successful run does not establish profile availability or end-to-end latency.', 'flows-muted'));
    updateOverview();
  }
  function render(data) {
    snapshot = data;
    var reference = data.reference;
    el('flowsReferenceTitle').textContent = text(reference.title);
    el('flowsSummary').textContent = text(reference.summary);
    el('flowsAsOf').textContent = 'Reference as of ' + text(reference.asOf) + ' · Sandbox: ' + text(data.sandbox);
    renderGraph(reference);
    renderOverview();
    var introductory = {
      id: 'architecture-overview', label: 'Architecture overview', description: 'One identity connects parallel destinations. Playback is a presentation, never a measurement of arrival.',
      steps: [
        { title: 'Start with shared identity', description: 'The Lab creates or updates source data. Recipient identity connects the warehouse branches.', nodeIds: ['lab', 'base', 'crm', 'snowflake'] },
        { title: 'Two warehouse paths', description: 'XDM source flows and REL CDC flows run independently. They are parallel routes, not successive stages.', nodeIds: ['rel', 'xdm-flow', 'rel-flow', 'aep'] },
        { title: 'Different destinations, different proofs', description: 'XDM person and activity datasets differ from REL datasets. Merged Profile and campaign readiness require their own checks. Query Service inspects storage.', nodeIds: ['xdm-profile', 'xdm-events', 'rel-datasets', 'profile', 'oc', 'query'] },
        { title: 'Direct routes bypass the warehouse', description: 'Lab profile streaming uses HTTP; activity uses Edge and a datastream. Their configuration does not prove delivery.', nodeIds: ['lab', 'http', 'edge', 'event'] },
      ].map(function (step) {
        return { ...step, nodeIds: step.nodeIds.filter(function (id) { return reference.nodes.some(function (value) { return value.id === id; }); }), timing: { kind: 'simulation', label: 'Illustration only; not elapsed pipeline time.' } };
      }),
    };
    [introductory].concat(reference.scenarios || []).forEach(function (value) {
      var button = node('button', value.label); button.type = 'button'; button.dataset.scenarioId = value.id;
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', function () { selectScenario(value); });
      el('flowsScenarios').appendChild(button);
    });
    selectScenario(introductory);
    (reference.industries || []).forEach(function (industry) {
      var card = node('article', undefined, 'flows-card');
      card.append(node('h3', industry.label), node('h4', 'Source'), node('p', industry.sourceDescription),
        node('h4', 'XDM'), node('p', industry.xdmDescription), node('h4', 'REL datasets'));
      list(card, industry.relDatasets); el('flowsIndustries').appendChild(card);
    });
    (reference.evidence || []).forEach(function (evidence) {
      var card = node('article', undefined, 'flows-card');
      card.append(node('h3', evidence.title), node('p', evidence.description));
      fields(card, [['Verified at', evidence.verifiedAt], ['Evidence level', evidence.level]]);
      el('flowsEvidence').appendChild(card);
    });
    (reference.notes || []).forEach(function (note) { el('flowsNotes').appendChild(node('li', note)); });
    renderLive(data.live);
    el('flowsMotionNote').textContent = reducedMotion.matches ? 'Reduced motion: autoplay is disabled. Use Previous, Next or the step list.' : 'Playback is paused until you choose Play.';
    el('flowsResults').hidden = false;
    var savedMode;
    try { savedMode = localStorage.getItem('aepDataFlowsTask'); } catch { console.warn('Data-flow task preference could not be read.'); }
    setMode(['monitor', 'trace'].includes(savedMode) ? savedMode : 'understand');
    updateView();
  }
  async function refreshStatus() {
    var user = auth.currentUser, epoch = generation;
    if (!current(user, epoch)) return;
    var requestController = controller = new AbortController();
    var timeout = setTimeout(function () { requestController.abort(); }, 30000);
    el('flowsLive').disabled = el('flowsReload').disabled = true;
    status('Reading reviewed AEP status without changing the selected profile or story…');
    try {
      var token = await user.getIdToken();
      if (!current(user, epoch)) return;
      var response = await fetch('/api/architecture/my-data-flows?sandbox=apalmer&refresh=true', {
        method: 'GET', headers: { Authorization: 'Bearer ' + token }, credentials: 'omit', cache: 'no-store', signal: requestController.signal,
      });
      if (!current(user, epoch)) return;
      if ([401, 403].includes(response.status)) {
        clear(); el('flowsControls').hidden = true; el('flowsSignIn').hidden = response.status !== 401;
        status('Access denied or sign-in expired. No private observations are retained.', true); return;
      }
      if (!response.ok) throw new Error('Status refresh failed (HTTP ' + response.status + ').');
      var data = await response.json();
      if (!current(user, epoch)) return;
      if (data.ok !== true || data.sandbox !== 'apalmer' || !data.live || !Array.isArray(data.live.flows)) throw new Error('Status refresh returned an invalid observation.');
      snapshot.live = data.live; liveFailed = false;
      renderLive(data.live); paintTraceNodes();
      var selected = snapshot.reference.nodes.find(function (value) { return value.id === selectedNode; });
      if (selected) inspect(selected);
      status('Read-only observations updated. Run metadata is not row-level proof.');
    } catch (error) {
      if (!current(user, epoch)) return;
      liveFailed = true; renderLive(snapshot.live); paintTraceNodes();
      status(error.name === 'AbortError' ? 'Status refresh timed out. Previous evidence is retained and marked; retry explicitly.' : error.message, true);
    } finally {
      clearTimeout(timeout);
      if (current(user, epoch)) { controller = null; el('flowsLive').disabled = el('flowsReload').disabled = false; }
    }
  }
  async function load(refresh) {
    if (refresh && snapshot) return refreshStatus();
    var epoch = ++generation;
    if (controller) controller.abort();
    clear();
    var user = auth.currentUser;
    var permitted = allowed(user);
    el('flowsControls').hidden = !permitted;
    el('flowsSignIn').hidden = !!user && !user.isAnonymous;
    if (!permitted) {
      status(user && !user.isAnonymous ? 'This page is restricted to the lab owner.' : 'Sign in with the lab owner account to view this page.');
      return;
    }
    var requestController = controller = new AbortController();
    var timeout = setTimeout(function () { requestController.abort(); }, 30000);
    el('flowsReload').disabled = el('flowsLive').disabled = true;
    status(refresh ? 'Reading live status…' : 'Loading protected reference…');
    try {
      var token = await user.getIdToken();
      if (!current(user, epoch)) return;
      var response = await fetch('/api/architecture/my-data-flows?sandbox=apalmer' + (refresh ? '&refresh=true' : ''), {
        method: 'GET', headers: { Authorization: 'Bearer ' + token }, credentials: 'omit', cache: 'no-store', signal: requestController.signal,
      });
      if (!current(user, epoch)) return;
      if (response.status === 401) {
        var unauthorized = new Error('Your sign-in is no longer accepted. Open the lab sign-in, then reload this page.');
        unauthorized.status = 401; throw unauthorized;
      }
      if (response.status === 403) {
        var forbidden = new Error('Access denied. The server restricts this page to the owner.');
        forbidden.status = 403; throw forbidden;
      }
      if (!response.ok) throw new Error('Unable to load data flows (HTTP ' + response.status + '). Retry with Reload reference.');
      var data = await response.json();
      if (!current(user, epoch)) return;
      if (data.ok !== true || data.sandbox !== 'apalmer' || !data.reference || !Array.isArray(data.reference.nodes)
        || !Array.isArray(data.reference.edges) || !Array.isArray(data.reference.scenarios)) throw new Error('The server returned an invalid reference. No details were loaded.');
      render(data);
      status(refresh ? 'Read-only status loaded. Review completeness and limitations below.' : 'Protected reference loaded. Live status is on demand.');
      readTrace(false);
    } catch (error) {
      if (!current(user, epoch)) return;
      clear();
      if (error.status === 401 || error.status === 403) el('flowsControls').hidden = true;
      if (error.status === 401) el('flowsSignIn').hidden = false;
      status(error.name === 'AbortError' ? 'The read timed out. Use Reload reference to retry.' : error.message, true);
    } finally {
      clearTimeout(timeout);
      if (generation === epoch) {
        controller = null;
        el('flowsReload').disabled = el('flowsLive').disabled = false;
      }
    }
  }
  el('flowsReload').addEventListener('click', function () { load(false); });
  el('flowsLive').addEventListener('click', function () { load(true); });
  el('flowsSchedule').addEventListener('click', loadScheduler);
  el('flowsHealthRefresh').addEventListener('click', loadScheduler);
  el('flowsScheduledProfilesRead').addEventListener('click', loadScheduledProfiles);
  el('flowsScheduledProfilesDay').addEventListener('change', renderScheduledProfiles);
  el('flowsSimulationMode').addEventListener('click', function () { setTraceMode(false); });
  el('flowsMonitorMode').addEventListener('click', function () { setMode('monitor'); });
  el('flowsTraceMode').addEventListener('click', function () { setTraceMode(true); });
  el('flowsMonitorFilter').addEventListener('change', function () { renderLive(snapshot?.live); });
  el('flowsClearSelection').addEventListener('click', function () {
    selectedNode = null; subsystem = null; updateView(); renderLive(snapshot?.live);
    el('flowsInspect').replaceChildren(node('h3', 'Reviewed pipeline observations'), node('p', 'Select a flow or component to inspect its evidence. No person-level delivery is inferred.'));
  });
  el('flowsReplay').addEventListener('click', function () { stop(); stepIndex = 0; showStep(); });
  el('flowsSpeed').addEventListener('change', function () {
    var playing = timer !== null; stop();
    el('flowsDiagramPanel').style.setProperty('--flows-pace', 2.2 / Number(el('flowsSpeed').value) + 's');
    if (playing) el('flowsPlay').click();
  });
  el('flowsMotion').addEventListener('change', animatePackets);
  el('flowsFollow').addEventListener('change', function () { if (el('flowsFollow').checked) showStep(); });
  el('flowsShowMap').addEventListener('click', function () {
    var visible = el('flowsDiagramPanel').dataset.mobileMap !== 'true';
    el('flowsDiagramPanel').dataset.mobileMap = String(visible);
    el('flowsShowMap').setAttribute('aria-expanded', String(visible));
    el('flowsShowMap').textContent = visible ? 'Show readable stage list' : 'Show interactive map';
    if (!overview) fit();
  });
  el('flowsTraceConfirm').addEventListener('change', traceButtons);
  el('flowsTraceNew').addEventListener('click', function () {
    if (el('flowsTraceNew').disabled) return;
    var wasWatching = traceWatching;
    if (wasWatching) stopWatching();
    traceNewRun = !traceNewRun;
    el('flowsTraceConfirm').checked = false;
    traceButtons();
    traceMessage(traceNewRun
      ? 'The previous profile receipt remains saved. ' + (wasWatching ? 'Watching is paused. ' : '') + 'Choose an industry and confirm to create a separate run.'
      : 'New profile cancelled. The previous run remains selected.');
  });
  el('flowsTraceClear').addEventListener('click', function () {
    if (el('flowsTraceClear').disabled || !traceRun) return;
    var cleared = traceRun.identity?.email || traceRun.id;
    try { localStorage.setItem('aepDataFlowsClearedRun', traceRun.id); } catch { console.warn('Cleared run could not be remembered after reload.'); }
    stopWatching();
    traceRun = null; traceNewRun = false; el('flowsTraceConfirm').checked = false;
    renderTrace();
    traceMessage('Cleared ' + text(cleared) + ' from this page. The test profile and its data stay in AEP. '
      + (tracePrefs?.ready ? 'Choose an industry and confirm to create a new profile.' : 'Set up profile generation before creating a test profile.'));
  });
  el('flowsTraceCreate').addEventListener('click', createTrace);
  el('flowsTraceCheck').addEventListener('click', function () { readTrace(true); });
  el('flowsTraceWatch').addEventListener('click', function () {
    if (traceWatching) {
      stopWatching();
      traceSequence += 1;
      if (traceController) traceController.abort();
      traceController = null; traceBusy = false;
      traceButtons();
      traceMessage('Watching stopped. Creation and ingestion continue; resume or Check now reads the same run.');
    } else {
      startWatching();
      if (traceWatching) readTrace(true);
    }
  });
  el('flowsPrevious').addEventListener('click', function () { stop(); stepIndex = Math.max(0, stepIndex - 1); showStep(); });
  el('flowsNext').addEventListener('click', function () { stop(); if (scenario) stepIndex = Math.min(scenario.steps.length - 1, stepIndex + 1); showStep(); });
  el('flowsPlay').addEventListener('click', function () {
    if (timer !== null) { stop(); return; }
    if (!scenario?.steps?.length) return;
    if (reducedMotion.matches) { el('flowsMotionNote').textContent = 'Reduced motion: use manual stepping; autoplay is disabled.'; return; }
    if (stepIndex === scenario.steps.length - 1) { stepIndex = 0; showStep(); }
    el('flowsPlay').textContent = 'Pause simulation';
    timer = setInterval(function () {
      if (!snapshot || !scenario || stepIndex >= scenario.steps.length - 1) { stop(); return; }
      stepIndex += 1; showStep();
      if (stepIndex === scenario.steps.length - 1) stop();
    }, 2200 / Number(el('flowsSpeed').value));
    animatePackets();
  });
  reducedMotion.addEventListener('change', function () {
    stop();
    if (snapshot) el('flowsMotionNote').textContent = reducedMotion.matches ? 'Reduced motion: use manual stepping; autoplay is disabled.' : 'Playback is paused until you choose Play.';
  });
  document.addEventListener('visibilitychange', function () { if (document.hidden) stop(); });
  el('flowsToggleDetails').addEventListener('click', function () {
    showDetails(el('flowsDiagramPanel').dataset.detailsOpen !== 'true');
  });
  el('flowsZoomIn').addEventListener('click', function () { el('flowsFollow').checked = false; applyZoom(zoom + .1); });
  el('flowsZoomOut').addEventListener('click', function () { el('flowsFollow').checked = false; applyZoom(zoom - .1); });
  el('flowsActualSize').addEventListener('click', function () { el('flowsFollow').checked = false; applyZoom(1); });
  el('flowsGraph').addEventListener('wheel', function () { el('flowsFollow').checked = false; }, { passive: true });
  el('flowsFit').addEventListener('click', function () { autoFit = true; revealGraph(); });
  el('flowsFocusView').addEventListener('click', function () {
    overview = false; subsystem = null; fullArchitecture = false; autoFit = true; updateView(); animatePackets();
  });
  el('flowsFullView').addEventListener('click', function () {
    overview = false; subsystem = null; fullArchitecture = true; autoFit = true; updateView(); animatePackets();
  });
  el('flowsOverviewView').addEventListener('click', function () { overview = true; subsystem = null; updateView(); animatePackets(); });
  el('flowsExpand').addEventListener('click', function () {
    var expanded = el('flowsGraph').dataset.expanded !== 'true';
    el('flowsGraph').dataset.expanded = String(expanded);
    el('flowsExpand').setAttribute('aria-expanded', String(expanded));
    el('flowsExpand').textContent = expanded ? 'Collapse diagram' : 'Expand diagram';
    fit();
  });
  el('flowsFullscreen').addEventListener('click', function () {
    el('flowsDialog').appendChild(el('flowsDiagramPanel'));
    el('flowsFullscreen').hidden = true; el('flowsCloseFullscreen').hidden = false;
    el('flowsDialog').showModal(); el('flowsCloseFullscreen').focus(); fit();
  });
  el('flowsCloseFullscreen').addEventListener('click', function () { closeFullscreen(); el('flowsFullscreen').focus(); fit(); });
  el('flowsDialog').addEventListener('cancel', function (event) {
    event.preventDefault(); closeFullscreen(); el('flowsFullscreen').focus(); fit();
  });
  var resizeObserver = new ResizeObserver(function () {
    if (!snapshot) return;
    if (autoFit) fit();
    if (overview) drawOverviewLinks();
  });
  resizeObserver.observe(el('flowsGraph'));
  resizeObserver.observe(el('flowsOverview'));
  window.addEventListener('pagehide', function () { generation += 1; if (controller) controller.abort(); clear(); status('Page closed. Reload to check owner access.'); });
  window.addEventListener('pageshow', function (event) { if (event.persisted && auth) load(false); });
  try {
    if (!window.firebase || !firebase.auth) throw new Error('Firebase sign-in could not load. Reload this page or open the lab sign-in.');
    if (!firebase.apps.length) firebase.initializeApp(window.firebaseDatabaseConfig);
    auth = firebase.auth();
    auth.onAuthStateChanged(function () { initializeScheduledProfileDay(); load(false); }, function () {
      generation += 1; if (controller) controller.abort(); clear();
      el('flowsControls').hidden = true; el('flowsSignIn').hidden = false;
      status('Unable to check your sign-in. Open the lab sign-in and try again.', true);
    });
  } catch (error) {
    clear(); el('flowsControls').hidden = true; el('flowsSignIn').hidden = false; status(error.message, true);
  }
})();
