(function () {
  'use strict';
  const model = window.DecisioningDemoModel || window.TuiDecisioning;
  const brand = model.brand || {};
  let state = { ...model.defaults };
  const $ = id => document.getElementById(id);
  const controls = new Map();
  const groups = new Map();
  const signalWidgets = new Map();
  let recipient = 'Alex', live = null, displayed = null, profileIdentity = null, held = '',
    embedded = parent !== window, generation = 0;
  function changed(keys) {
    generation++; held = '';
    window.dispatchEvent(new CustomEvent('tui-signals-changed', { detail: { keys } }));
  }
  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function image(src, alt, className) {
    const img = el('img', undefined, className);
    img.src = src;
    img.alt = alt;
    return img;
  }
  function buildSignals() {
    const icons = { Holiday: '\u2708', Support: '\u260e', Shopping: '\u2315', Preferences: '\u263a', Consent: '\u26e8' };
    for (const field of model.fields) {
      if (!groups.has(field.group)) {
        const detail = el('details', undefined, 'signal-group');
        detail.dataset.group = field.group;
        const summary = el('summary');
        const icon = el('span', icons[field.group], 'signal-icon');
        icon.setAttribute('aria-hidden', 'true');
        summary.append(icon, el('span', field.group), el('span', undefined, 'signal-chevron'));
        detail.append(summary);
        groups.set(field.group, detail);
        $('signals').append(detail);
      }
      const label = el('div', undefined, 'signal-field');
      const id = 'signal-' + field.key;
      const heading = el('div', undefined, 'signal-field-heading');
      const caption = el('label', field.label);
      caption.htmlFor = id;
      const path = el('code', field.path.split('.').at(-1));
      path.title = field.path;
      heading.append(caption, path);
      label.append(heading);
      const input = el(field.type === 'number' ? 'input' : 'select');
      input.id = id;
      if (field.type === 'number') {
        input.type = 'number';
        input.min = field.min;
        input.max = field.max;
        input.step = field.step || 1;
      } else {
        const values = field.type === 'boolean' ? [true, false] : field.values;
        for (const value of values) {
          const option = el('option', field.type === 'boolean' ? (value ? 'Yes' : 'No') : value);
          option.value = String(value);
          input.append(option);
        }
      }
      input.value = String(state[field.key]);
      input.addEventListener(field.type === 'number' ? 'input' : 'change', () => {
        if (!input.checkValidity() || input.value === '') {
          input.setAttribute('aria-invalid', 'true');
          changed([field.key]);
          render();
          return;
        }
        input.removeAttribute('aria-invalid');
        state[field.key] = field.type === 'boolean' ? input.value === 'true' :
          field.type === 'number' ? Number(input.value) : input.value;
        changed([field.key]);
        document.querySelectorAll('#scenario-pills button').forEach(button => button.setAttribute('aria-pressed', 'false'));
        render();
      });
      controls.set(field.key, input);
      label.append(input);
      if (field.type !== 'number') {
        input.hidden = true;
        const segments = el('div', undefined, 'signal-segments');
        segments.setAttribute('role', 'group');
        segments.setAttribute('aria-label', field.label);
        label.append(segments);
        signalWidgets.set(field.key, () => {
          const values = [...input.options].map(option => option.value);
          if (segments.childElementCount !== values.length) {
            segments.replaceChildren();
            for (const value of values) {
              const button = el('button', field.type === 'boolean' ? (value === 'true' ? 'Yes' : 'No') : value);
              button.type = 'button';
              button.dataset.value = value;
              button.addEventListener('click', () => {
                input.value = value;
                input.dispatchEvent(new Event('change', { bubbles: true }));
              });
              segments.append(button);
            }
          }
          for (const button of segments.children) {
            button.setAttribute('aria-pressed', String(button.dataset.value === input.value));
            button.disabled = input.disabled;
          }
        });
      } else if (field.key === 'days') {
        const range = el('input', undefined, 'signal-range');
        range.type = 'range'; range.min = field.min; range.max = field.max; range.step = 1;
        range.setAttribute('aria-label', field.label + ' slider');
        range.addEventListener('input', () => {
          input.value = range.value; input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        label.append(range);
        const stored = field.toProfile ? el('small', undefined, 'rule-label') : null;
        if (stored) label.append(stored);
        signalWidgets.set(field.key, () => {
          range.max = Math.max(field.max, Number(input.value) || 0);
          range.value = input.value;
          range.disabled = input.disabled;
          if (stored) stored.textContent = Number.isInteger(Number(input.value)) && input.value !== ''
            ? 'Stored arrival: ' + field.toProfile(Number(input.value)) : 'Enter a whole number of days.';
        });
      }
      groups.get(field.group).append(label);
    }
  }
  function useScenario(index) {
    const scenario = model.demoScenarios[index];
    const previous = state;
    state = { ...model.defaults, ...scenario.preset };
    const updates = [...new Set([...scenario.signalKeys, ...model.fields.filter(f => previous[f.key] !== state[f.key]).map(f => f.key)])];
    changed(updates);
    for (const [key, input] of controls) {
      input.value = String(state[key]);
      input.removeAttribute('aria-invalid');
    }
    groups.forEach(detail => { detail.open = false; });
    for (const key of scenario.signalKeys) {
      const field = model.fields.find(f => f.key === key);
      groups.get(field.group).open = true;
    }
    document.querySelectorAll('#scenario-pills button').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.scenario === String(index)));
    });
    render(true);
  }
  function buildScenarios() {
    model.demoScenarios.forEach((scenario, index) => {
      const button = el('button', scenario.rank + ' / ' + scenario.name);
      button.type = 'button';
      button.dataset.scenario = index;
      button.title = model.objectives.find(o => o.key === scenario.expectedObjective).label;
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => useScenario(index));
      $('scenario-pills').append(button);
    });
  }
  function nbaCard(item, objective, eligible, rank, selected) {
    const card = el('div', undefined, 'nba-card' + (!eligible ? ' nba-card--off' : '') + (selected ? ' nba-card--winner' : ''));
    card.dataset.offer = item.key;
    card.append(el('span', eligible ? String(rank) : '-', 'nba-rank'));
    const main = el('div', undefined, 'nba-main');
    main.append(el('strong', (selected ? '\u2605 ' : '') + item.name, 'nba-name'));
    if (eligible) {
      const objectivePriority = (model.objectives.length - model.objectives.indexOf(objective)) * 100;
      const contributions = [['Objective', objectivePriority], ['Item', item.priority - objectivePriority]];
      const bar = el('div', undefined, 'nba-bar'), legend = el('div', undefined, 'nba-components');
      bar.setAttribute('aria-hidden', 'true');
      contributions.forEach(([label, value], index) => {
        const segment = el('i', undefined, 'nba-component-' + index);
        segment.style.width = (value / item.priority * 100) + '%'; bar.append(segment);
        const entry = el('span', undefined, 'nba-component-' + index);
        entry.append(el('i'), document.createTextNode(label + ' '), el('b', String(value))); legend.append(entry);
      });
      main.append(bar, legend);
      card.append(main, el('b', String(item.priority), 'nba-score'));
    } else {
      main.append(el('p', item.rule ? model.describe(item.rule) : 'Requires the objective and consent gates.', 'nba-why'));
      card.append(main);
    }
    return card;
  }
  function renderLadder(result, scenarioChosen) {
    const open = new Set(Array.from(document.querySelectorAll('.objective[open]')).map(n => n.dataset.key));
    $('objectives').replaceChildren();
    for (const [index, o] of model.objectives.entries()) {
      const row = result.ladder[index];
      const winner = result.objective === o.key;
      const detail = el('details', undefined, 'objective');
      detail.dataset.key = o.key;
      detail.dataset.winner = String(winner);
      detail.dataset.rank = index + 1;
      detail.dataset.after = String(!!result.objective && index > model.objectives.findIndex(o => o.key === result.objective));
      detail.open = scenarioChosen ? winner : open.has(o.key);
      const summary = el('summary');
      const title = el('span', o.label, 'objective-name');
      title.append(el('small', o.subtitle));
      const status = winner ? 'Selected' : row.eligible
        ? (row.offers.some(item => item.eligible) ? 'Eligible \u00b7 not reached' : 'No eligible item') : 'Not eligible';
      summary.append(el('span', String(index + 1), 'rank'), title, el('span', status, 'objective-state'));
      const body = el('div', undefined, 'objective-body');
      body.append(el('p', model.describe(o.rule), 'rule-label'));
      body.append(el('p', row.offers.filter(item => item.eligible).length + ' of ' + o.offers.length +
        ' items eligible. ' + (winner ? 'See the ranked cards below.' : 'Only the first qualifying objective is selected.'), 'rule-label'));
      detail.append(summary, body);
      $('objectives').append(detail);
    }
    if (scenarioChosen) $('eligible-details').open = !!result.offer;
    $('eligible-items').replaceChildren();
    const objective = model.objectives.find(o => o.key === result.objective);
    $('eligible-objective').textContent = objective ? (model.objectives.indexOf(objective) + 1) + ' \u00b7 ' + objective.label : 'No objective selected';
    if (!objective) { $('eligible-items').append(el('p', result.reason, 'nba-why')); return; }
    const row = result.ladder.find(o => o.key === objective.key);
    const ranked = objective.offers.filter(item => row.offers.find(candidate => candidate.key === item.key).eligible)
      .sort((a, b) => b.priority - a.priority);
    ranked.forEach((item, index) => $('eligible-items').append(nbaCard(item, objective, true, index + 1, index === 0)));
    const off = objective.offers.filter(item => !row.offers.find(candidate => candidate.key === item.key).eligible);
    if (off.length) $('eligible-items').append(el('p', 'Not eligible right now', 'nba-off-label'));
    off.forEach(item => $('eligible-items').append(nbaCard(item, objective, false)));
  }
  function cta(text) {
    const button = el('button', text, 'preview-cta');
    button.type = 'button';
    button.setAttribute('aria-label', text);
    button.addEventListener('click', () => {
      $('preview-feedback').textContent = '"' + text + '" is not connected to a booking service.';
    });
    return button;
  }
  function email(offer) {
    const table = el('table', undefined, 'email-card');
    table.setAttribute('role', 'presentation');
    table.setAttribute('width', '600');
    const tbody = el('tbody');
    function row(content, className) {
      const tr = el('tr');
      const td = el('td', undefined, className);
      td.append(content);
      tr.append(td);
      tbody.append(tr);
    }
    row(brand.logoUrl ? image(brand.logoUrl, brand.name, 'email-logo cp-logo')
      : brand.name ? el('strong', brand.name, 'cp-wordmark') : image('tui-decisioning-assets/tui-logo.svg', 'TUI', 'email-logo'));
    row(image(offer.image, offer.imageAlt, 'email-photo'), 'email-photo-cell');
    row(el('span', 'Hi ' + recipient + ', here is your next ' + (brand.moment || 'holiday moment') + '.', 'eyebrow'));
    if (offer.content.title) row(el('div', offer.content.title), 'email-heading');
    if (offer.content.fullDescription) row(el('div', offer.content.fullDescription), 'email-copy');
    if (offer.content.fullCTA) row(cta(offer.content.fullCTA));
    table.append(tbody);
    return table;
  }
  function hold(reason) {
    const card = el('div', undefined, 'hold-card');
    card.append(el('span', 'A MOMENT OF PAUSE', 'eyebrow'), el('h3', 'No content selected'), el('p', reason));
    return card;
  }
  function mobileApp(offer) {
    const card = el('article', undefined, 'app-offer');
    const copy = el('div', undefined, 'app-offer-copy');
    if (offer.content.title) copy.append(el('h3', offer.content.title, 'app-offer-title'));
    if (offer.content.fullDescription) copy.append(el('p', offer.content.fullDescription));
    if (offer.content.fullCTA) copy.append(cta(offer.content.fullCTA));
    card.append(image(offer.image, offer.imageAlt, 'app-offer-image'), copy);
    return card;
  }
  function renderPreview(result) {
    $('app-greeting').textContent = 'Hi ' + recipient;
    if ($('preview-source')) {
      $('preview-source').dataset.live = String(!!live);
      $('preview-source').textContent = live ? 'Live AJO / Edge content from the configured policy. Local scenario ranking is not live eligibility evidence.' +
        (!live.title && !live.description ? ' The decision returned an image without headline or description.' : '')
        : brand.showSimulation === false ? 'Awaiting a live decision. Scenarios simulate eligibility only; no local offer images or copy are displayed.'
          : 'Simulated eligibility / local catalog preview. No live AJO response.';
    }
    if (live && displayed === live && !held) return;
    const objective = model.objectives.find(o => o.key === result.objective);
    let offer = brand.showSimulation !== false && (!embedded || brand.showSimulation) &&
      objective && objective.offers.find(item => item.key === result.offer);
    if (live) offer = { image: live.url, imageAlt: 'Image returned by the configured live decision',
      content: { title: live.title || '', fullDescription: live.description || '' } };
    if (held && !live) offer = null;
    $('preview-feedback').textContent = '';
    document.querySelectorAll('.subject-line').forEach(node => {
      node.textContent = offer && offer.content.title ? 'Subject: ' + offer.content.title : 'No subject returned / no email sent';
    });
    displayed = live;
    if (!offer) {
      const reason = held || (embedded || brand.showSimulation === false
        ? 'Run live decision to retrieve content for the selected profile.' : result.reason);
      for (const id of ['email-preview', 'mobile-preview', 'web-preview']) $(id).replaceChildren(hold(reason));
      return;
    }
    $('email-preview').replaceChildren(email(offer));
    $('mobile-preview').replaceChildren(mobileApp(offer));
    const hero = el('div', undefined, 'web-hero');
    const copy = el('div', undefined, 'web-hero-copy');
    if (offer.content.title) copy.append(el('h3', offer.content.title));
    if (offer.content.fullDescription) copy.append(el('p', offer.content.fullDescription));
    if (offer.content.fullCTA) copy.append(cta(offer.content.fullCTA));
    hero.append(image(offer.image, offer.imageAlt), copy);
    $('web-preview').replaceChildren(hero);
  }
  function render(scenarioChosen) {
    signalWidgets.forEach(sync => sync());
    const result = model.evaluate(state);
    const invalid = Array.from(controls.values()).some(input => input.getAttribute('aria-invalid') === 'true');
    if (invalid || held) {
      if (!embedded) live = null;
      result.objective = null;
      result.offer = null;
      result.reason = held || (embedded && live
        ? 'Enter valid staged signals before Apply. The last AEP decision remains displayed.'
        : 'Content held: enter valid values for the highlighted signals. Previous content has been removed.');
      result.ladder.forEach(row => {
        row.eligible = false;
        row.offers.forEach(item => { item.eligible = false; });
      });
    }
    renderLadder(result, scenarioChosen);
    renderPreview(result);
    $('fixture-summary').textContent = model.fields.map(field => field.label + ': ' + (state[field.key] ?? 'Not set')).join('. ') +
      (embedded ? '. Staged signals, not confirmed profile facts.' : '. No data was loaded from AEP.');
    $('preview-feedback').textContent = '';
  }
  function setChannel(channel, push) {
    if (!['email', 'mobile', 'web'].includes(channel)) channel = 'email';
    document.querySelectorAll('[data-channel]').forEach(tab => {
      const active = tab.dataset.channel === channel;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      $('panel-' + tab.dataset.channel).hidden = !active;
    });
    if (brand.fullWidthWeb) $('workspace').dataset.channel = channel;
    if (push || parent !== window) {
      const url = new URL(location.href);
      url.searchParams.set('channel', channel);
      if (parent !== window) {
        history.replaceState({}, '', url);
        if (push) parent.postMessage({ type: 'tui-channel', channel }, location.origin);
      } else history.pushState({}, '', url);
    }
  }
  function setupTabs() {
    const tabs = Array.from(document.querySelectorAll('[data-channel]'));
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => setChannel(tab.dataset.channel, true));
      tab.addEventListener('keydown', event => {
        let next;
        if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
        if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
        if (event.key === 'Home') next = 0;
        if (event.key === 'End') next = tabs.length - 1;
        if (next === undefined) return;
        event.preventDefault();
        tabs[next].focus();
        setChannel(tabs[next].dataset.channel, true);
      });
    });
    window.addEventListener('popstate', () => setChannel(new URLSearchParams(location.search).get('channel'), false));
    window.addEventListener('message', event => {
      if (event.origin !== location.origin || event.source !== parent || !event.data) return;
      if (event.data.type === 'tui-theme') {
        if (event.data.dark) document.documentElement.setAttribute('data-aep-theme', 'dark');
        else document.documentElement.removeAttribute('data-aep-theme');
      }
      if (event.data.type === 'tui-set-channel') setChannel(event.data.channel, false);
    });
    setChannel(new URLSearchParams(location.search).get('channel'), false);
  }
  function resizePanes() {
    const workspace = $('workspace'), storage = (brand.prefix || 'tuiDecisioning') + 'PaneRatios';
    const minima = { signals: 230, decision: 300, preview: 340 };
    let ratios = { signals: .22, preview: .36 }, widths;
    try {
      const saved = JSON.parse(localStorage.getItem(storage));
      if (saved && ['signals', 'preview'].every(key => Number.isFinite(saved[key]) && saved[key] > 0 && saved[key] < 1) &&
        saved.signals + saved.preview < 1) ratios = saved;
    } catch (error) { console.warn('Pane ratios could not be read', error); }
    const available = () => workspace.clientWidth - parseFloat(getComputedStyle(workspace).paddingLeft) -
      parseFloat(getComputedStyle(workspace).paddingRight) - 20;
    function layout() {
      if (innerWidth <= 1150) return;
      const total = available();
      widths = {
        signals: Math.max(minima.signals, Math.min(total - minima.decision - minima.preview, total * ratios.signals)),
        preview: Math.max(minima.preview, total * ratios.preview),
      };
      widths.preview = Math.min(widths.preview, total - widths.signals - minima.decision);
      workspace.style.setProperty('--signals-width', widths.signals + 'px');
      workspace.style.setProperty('--preview-width', widths.preview + 'px');
      document.querySelectorAll('.gutter').forEach(gutter => {
        const key = gutter.dataset.pane, other = key === 'signals' ? 'preview' : 'signals';
        gutter.setAttribute('aria-valuemin', minima[key]);
        gutter.setAttribute('aria-valuemax', Math.floor(total - widths[other] - minima.decision));
        gutter.setAttribute('aria-valuenow', Math.round(widths[key]));
      });
    }
    function size(key, value) {
      const total = available(), other = key === 'signals' ? 'preview' : 'signals';
      widths[key] = Math.max(minima[key], Math.min(total - widths[other] - minima.decision, value));
      ratios = { signals: widths.signals / total, preview: widths.preview / total };
      layout();
      try { localStorage.setItem(storage, JSON.stringify(ratios)); }
      catch (error) { console.warn('Pane ratios could not be saved', error); }
    }
    document.querySelectorAll('.gutter').forEach(gutter => {
      const key = gutter.dataset.pane, direction = key === 'signals' ? 1 : -1;
      gutter.addEventListener('dblclick', () => size(key, available() * (key === 'signals' ? .22 : .36)));
      gutter.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        size(key, event.key === 'Home' ? Number(gutter.getAttribute('aria-valuemin')) :
          event.key === 'End' ? Number(gutter.getAttribute('aria-valuemax')) :
          widths[key] + direction * (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 96 : 24));
      });
      gutter.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        event.preventDefault();
        const start = event.clientX;
        const width = widths[key];
        gutter.setPointerCapture(event.pointerId);
        const move = current => size(key, width + direction * (current.clientX - start));
        const done = () => {
          if (gutter.hasPointerCapture(event.pointerId)) gutter.releasePointerCapture(event.pointerId);
          gutter.removeEventListener('pointermove', move);
          gutter.removeEventListener('pointerup', done);
          gutter.removeEventListener('pointercancel', done);
        };
        gutter.addEventListener('pointermove', move);
        gutter.addEventListener('pointerup', done);
        gutter.addEventListener('pointercancel', done);
      });
    });
    new ResizeObserver(layout).observe(workspace);
    layout();
  }
  $('reset').addEventListener('click', () => {
    state = { ...model.defaults };
    changed(model.fields.map(f => f.key));
    controls.forEach((input, key) => { input.value = String(state[key]); input.removeAttribute('aria-invalid'); });
    groups.forEach(group => { group.open = false; });
    document.querySelectorAll('.objective').forEach(detail => { detail.open = false; });
    document.querySelectorAll('#scenario-pills button').forEach(button => button.setAttribute('aria-pressed', 'false'));
    $('eligible-details').open = false;
    render();
  });
  $('expand').addEventListener('click', () => document.querySelectorAll('.objective').forEach(detail => { detail.open = true; }));
  $('collapse').addEventListener('click', () => document.querySelectorAll('.objective').forEach(detail => { detail.open = false; }));
  if ($('catalog-stats')) {
    const rules = model.objectives.reduce((count, o) => count + 1 + o.offers.filter(item => item.rule).length, 0);
    const priorities = model.objectives.flatMap(objective => objective.offers.map(offer => offer.priority)).filter(Number.isFinite);
    $('catalog-stats').textContent = rules + ' local eligibility rules / ' + model.demoScenarios.length + ' scenario buttons. ' +
      model.scenarios.length + ' local regression cases.' +
      (priorities.length ? ' Item priorities: ' + Math.max(...priorities) + ' to ' + Math.min(...priorities) + '.' : '') +
      ' Simulation only; no Adobe catalog configuration is implied.';
  }
  buildSignals();
  buildScenarios();
  document.querySelectorAll('[data-app-action]').forEach(button => {
    button.setAttribute('aria-label', button.dataset.appAction);
    button.addEventListener('click', () => {
      $('preview-feedback').textContent = '"' + button.dataset.appAction + '" is not connected to an app service.';
    });
  });
  setupTabs();
  resizePanes();
  window.TuiDecisioningVisualiser = {
    setBusy(busy) {
      document.querySelectorAll('#signals input,#signals select,#signals button,#scenario-pills button,#reset').forEach(input => { input.disabled = busy; });
    },
    getState() {
      if ([...controls.values()].some(input => input.value === '' || !input.checkValidity())) throw new Error('Enter valid profile signals before Apply.');
      return { ...state };
    },
    setEmbedded() {
      embedded = true; document.querySelector('.fictional-drawer').hidden = true;
      for (const input of controls.values()) if (input.type === 'number') {
        input.removeAttribute('min'); input.removeAttribute('max'); input.step = 'any';
      }
      this.setProfile(null);
    },
    setProfile(data) {
      generation++;
      if (!data?.contextKey || data.contextKey !== profileIdentity) live = null;
      profileIdentity = data?.contextKey || null;
      held = ''; state = { ...model.defaults, ...data?.state };
      recipient = data?.firstName || brand.recipientLabel || 'customer';
      document.querySelectorAll('.recipient-label').forEach(node => { node.textContent = data ? 'To: ' + recipient + (data.email ? ' <' + data.email + '>' : '') : 'No recipient selected'; });
      for (const [key, input] of controls) {
        if (input.tagName === 'SELECT' && ![...input.options].some(option => option.value === String(state[key]))) {
          const option = el('option', String(state[key])); option.value = String(state[key]); input.append(option);
        }
        input.value = String(state[key]); input.removeAttribute('aria-invalid');
      }
      render();
    },
    hold(reason) { generation++; held = reason; render(); },
    async prepareDecision(decision) {
      const current = generation;
      await new Promise((resolve, reject) => {
        const img = new Image();
        const timer = setTimeout(() => { img.onload = img.onerror = null; reject(new Error('Live image timed out. Previous preview retained.')); }, 30000);
        img.onload = () => { clearTimeout(timer); resolve(); };
        img.onerror = () => { clearTimeout(timer); reject(new Error('Live decision image could not load. Previous preview retained.')); };
        img.src = decision.url;
      });
      if (current !== generation) throw new Error('Profile context changed while loading decision image.');
    },
    commitDecision(decision) {
      live = decision; held = ''; render();
    },
    async setDecision(decision) {
      await this.prepareDecision(decision);
      this.commitDecision(decision);
    },
  };
  render();
})();
