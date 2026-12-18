(function () {
  'use strict';
  var params = new URLSearchParams(location.search);
  var collection = params.get('collection') || 'customer-demos';
  var browsePermitted = false;
  var form = document.getElementById('demoDiscoveryFilters');
  var search = document.getElementById('demoDiscoverySearch');
  var owner = document.getElementById('demoDiscoveryOwner');
  var channel = document.getElementById('demoDiscoveryChannel');
  var recipe = document.getElementById('demoDiscoveryRecipe');
  var sandboxOnly = document.getElementById('demoDiscoverySandbox');
  var experimental = document.getElementById('demoDiscoveryExperimental');
  var results = document.getElementById('demoDiscoveryResults');
  var status = document.getElementById('demoDiscoveryStatus');
  var inventoryError = document.getElementById('demoDiscoveryInventoryError');
  var retry = document.getElementById('demoDiscoveryRetry');
  var labels = { 'customer-demos': 'Customer demos', 'reusable-experiences': 'Reusable experiences', 'demo-recipes': 'Demo recipes' };
  if (!labels[collection]) collection = 'customer-demos';
  if (params.get('recipe')) recipe.dataset.initial = params.get('recipe');

  function node(tag, text, className) {
    var element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function options(select, values) {
    var selected = select.value || select.dataset.initial || '';
    while (select.options.length > 1) select.remove(1);
    Array.from(new Set(values.filter(Boolean))).sort().forEach(function (value) {
      select.add(new Option(value, value));
    });
    var available = Array.from(select.options).some(function (option) { return option.value === selected; });
    select.value = available ? selected : '';
    if (available) delete select.dataset.initial;
  }

  function appendLink(parent, href, label) {
    var link = node('a', label);
    link.href = href;
    parent.appendChild(link);
  }

  function render() {
    if (!window.AepLabNav || !window.AepNavInDev) return;
    var api = window.AepLabNav;
    var records = api.getDestinations({ includeFiltered: browsePermitted }).filter(function (record) {
      return record.collection === collection &&
        (!browsePermitted || !record.inDevelopment || window.AepNavInDev.isInDevCapabilitiesEnabled());
    });
    experimental.checked = window.AepNavInDev.isInDevCapabilitiesEnabled();
    options(owner, records.flatMap(function (record) { return record.demoMeta && record.demoMeta.owners || []; }));
    options(channel, records.map(function (record) { return record.channel; }));
    options(recipe, records.map(function (record) { return record.recipeId; }));
    var query = search.value.trim().toLowerCase();
    var sandbox = window.AepGlobalSandbox && window.AepGlobalSandbox.getSandboxName
      ? window.AepGlobalSandbox.getSandboxName() : localStorage.getItem('aepGlobalSandboxName');
    records = records.filter(function (record) {
      var meta = record.demoMeta || {};
      var text = [record.label, record.brand, record.purpose, record.channel, record.recipeId].concat(record.aliases || []).join(' ').toLowerCase();
      return (!query || text.indexOf(query) !== -1) &&
        (!owner.value || (meta.owners || []).indexOf(owner.value) !== -1) &&
        (!channel.value || record.channel === channel.value) &&
        (!recipe.value || record.recipeId === recipe.value) &&
        (!sandboxOnly.checked || (sandbox && (meta.sandboxes || []).indexOf(sandbox) !== -1));
    });
    results.replaceChildren();
    records.forEach(function (record) {
      var card = node('article', '', 'demo-discovery-card');
      card.appendChild(node('h3', record.label));
      card.appendChild(node('p', record.purpose));
      var details = [record.subtype, record.channel, record.provider, record.recipeId];
      if (record.demoMeta && record.demoMeta.owners) details.push('Owner: ' + record.demoMeta.owners.join(', '));
      if (record.inDevelopment) details.push('Experimental');
      card.appendChild(node('small', details.filter(Boolean).join(' / ')));
      var links = node('nav');
      links.setAttribute('aria-label', record.label + ' actions');
      if (record.subtype === 'recipe') {
        card.appendChild(node('p', record.recipeId === 'loyalty.v1'
          ? 'Real member state, explicit signup and Spend purchases; Journey Content Cards and Featured Offers remain independent.'
          : 'Response-driven web placement rendering with explicit surfaces; local previews are not Adobe decisions.'));
        var previews = api.getDestinations().filter(function (item) {
          return item.collection === 'customer-demos' && item.recipeId === record.recipeId;
        });
        previews.forEach(function (preview) { appendLink(links, preview.href, 'Reference preview: ' + preview.label); });
        appendLink(links, 'brand-scraper.html?recipe=' + encodeURIComponent(record.recipeId), 'Create from recipe');
        card.appendChild(node('small', 'Sandbox bindings, content publication and runtime acceptance are separate steps. No preview sends automatically.'));
      } else {
        appendLink(links, record.href, 'Open ' + (record.channel || 'demo'));
        if (record.recipeId) appendLink(links, '?collection=demo-recipes&recipe=' + encodeURIComponent(record.recipeId), 'About this recipe');
      }
      card.appendChild(links);
      results.appendChild(card);
    });
    status.textContent = records.length
      ? labels[collection] + ': ' + records.length + ' permitted launch variants. ' + (browsePermitted ? 'Personal owner/hide filters ignored in this view.' : 'Saved visibility preferences apply.')
      : 'No matches. Clear filters or browse permitted demos. Experimental capabilities remain opt-in; access restrictions always apply.';
    var state = api.getInventoryState();
    inventoryError.hidden = state.status !== 'error';
    retry.hidden = state.status !== 'error';
    inventoryError.textContent = state.status === 'error'
      ? state.error + ' Static destinations and any last-known generated inventory remain available.' : '';
    if (state.status === 'loading') status.textContent += ' Loading generated inventory...';
    document.querySelectorAll('[data-collection]').forEach(function (link) {
      if (link.dataset.collection === collection) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
  }
  form.addEventListener('submit', function (event) { event.preventDefault(); });
  form.addEventListener('input', function (event) { if (event.target !== experimental) render(); });
  form.addEventListener('reset', function () { window.setTimeout(render, 0); });
  document.getElementById('demoDiscoveryBrowse').addEventListener('click', function () {
    browsePermitted = true;
    form.reset();
    render();
  });
  experimental.addEventListener('change', function () {
    window.AepNavInDev.setInDevCapabilitiesEnabled(experimental.checked);
    window.dispatchEvent(new CustomEvent('aep-nav-indev-visibility-change'));
  });
  retry.addEventListener('click', function () { window.AepLabNav.refreshInventory(); render(); });
  window.addEventListener('aep-lab-nav-updated', render);
  render();
})();
