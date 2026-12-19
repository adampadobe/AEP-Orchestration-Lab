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
  var preferenceError = document.getElementById('demoDiscoveryPreferenceError');
  var viewButtons = document.querySelectorAll('[data-discovery-view]');
  var viewKey = 'aepDemoDiscoveryView';
  var view = 'tiles';
  try {
    if (localStorage.getItem(viewKey) === 'list') view = 'list';
  } catch (error) {
    preferenceError.hidden = false;
    preferenceError.textContent = 'Your view preference could not be read. Tiles is the default.';
  }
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

  function entryHeading(tag, label, record) {
    var icons = {
      '/profile-viewer/social/facebook.html': 'facebook',
      '/profile-viewer/social/linkedin.html': 'linkedin',
      '/profile-viewer/social/tiktok.html': 'tiktok',
      '/profile-viewer/ipad-demo.html': 'tablet',
      '/profile-viewer/call-centre-demo-v1.html': 'contact-centre',
      'recipe:loyalty.v1': 'loyalty',
      'recipe:decisioning.v1': 'decisioning',
    };
    var icon = record && (icons[record.id] || icons[record.route]);
    if (!icon) return node(tag, label);
    var heading = node(tag, '', 'demo-discovery-entry-heading');
    var badge = node('span', '', 'demo-discovery-entry-icon');
    badge.setAttribute('aria-hidden', 'true');
    if (['facebook', 'linkedin', 'tiktok'].indexOf(icon) !== -1) {
      badge.classList.add('demo-discovery-entry-icon--brand');
      var image = node('img', '', 'demo-discovery-entry-brand');
      image.src = 'images/ecosystem-vendor-logos/' + icon + '.svg';
      image.alt = '';
      badge.appendChild(image);
    } else {
      badge.appendChild(node('span', '', 'demo-discovery-entry-mark demo-discovery-entry-mark--' + icon));
    }
    heading.appendChild(badge);
    heading.appendChild(node('span', label));
    return heading;
  }

  function applyView() {
    results.dataset.view = view;
    viewButtons.forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.discoveryView === view));
    });
  }

  function render() {
    if (!window.AepLabNav || !window.AepNavInDev || !window.AepLabNavData) return;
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
      ? window.AepGlobalSandbox.getSandboxName() : '';
    if (!sandbox) {
      try { sandbox = localStorage.getItem('aepGlobalSandboxName'); }
      catch (error) {
        preferenceError.hidden = false;
        preferenceError.textContent = 'Local preferences are unavailable. Current-sandbox filtering requires a selected sandbox.';
      }
    }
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
    var socialGroup;
    var groups = collection === 'customer-demos' ? window.AepLabNavData.customerGroups(records)
      : records.map(function (record) {
        if (collection === 'reusable-experiences' && record.familyId === 'demoSocial') {
          if (!socialGroup) socialGroup = { label: 'Social', records: [], grouped: true };
          socialGroup.records.push(record);
          return socialGroup.records.length === 1 ? socialGroup : null;
        }
        return { label: record.label, records: [record] };
      }).filter(Boolean);
    groups.forEach(function (group) {
      var grouped = collection === 'customer-demos' || group.grouped;
      var card = node('article', '', 'demo-discovery-card');
      card.appendChild(entryHeading('h3', group.label, grouped ? null : group.records[0]));
      if (grouped) {
        card.appendChild(node('p', group.records.length + ' matching launch variant' + (group.records.length === 1 ? '' : 's'), 'demo-discovery-count'));
      }
      group.records.forEach(function (record) {
        var label = record.familyId === 'demoSocial' ? record.label.replace(/^Social - /, '') : record.label;
        var destination = node('section', '', 'demo-discovery-destination');
        if (grouped) destination.appendChild(entryHeading('h4', label, record));
        destination.appendChild(node('p', record.purpose));
        var details = [record.subtype, record.channel, record.provider, record.recipeId];
        if (record.demoMeta && record.demoMeta.owners) details.push('Owner: ' + record.demoMeta.owners.join(', '));
        if (record.inDevelopment) details.push('Experimental');
        destination.appendChild(node('small', details.filter(Boolean).join(' / ')));
        var links = node('nav');
        links.setAttribute('aria-label', label + ' actions');
        if (record.subtype === 'recipe') {
          destination.appendChild(node('p', record.recipeId === 'loyalty.v1'
            ? 'Real member state, explicit signup and Spend purchases; Journey Content Cards and Featured Offers remain independent.'
            : 'Response-driven web placement rendering with explicit surfaces; local previews are not Adobe decisions.'));
          var previews = api.getDestinations().filter(function (item) {
            return item.collection === 'customer-demos' && item.recipeId === record.recipeId;
          });
          previews.forEach(function (preview) { appendLink(links, preview.href, 'Reference preview: ' + preview.label); });
          appendLink(links, 'demo-recipe-create.html?recipe=' + encodeURIComponent(record.recipeId), 'Create from recipe');
          destination.appendChild(node('small', 'Sandbox bindings, content publication and runtime acceptance are separate steps. No preview sends automatically.'));
        } else {
          appendLink(links, record.href, 'Open ' + label + ' (' + (record.channel || 'demo') + ')');
          if (record.recipeId) appendLink(links, '?collection=demo-recipes&recipe=' + encodeURIComponent(record.recipeId), 'About this recipe');
        }
        destination.appendChild(links);
        card.appendChild(destination);
      });
      results.appendChild(card);
    });
    status.textContent = records.length
      ? labels[collection] + ': ' + (collection === 'customer-demos'
        ? groups.length + ' customer group' + (groups.length === 1 ? '' : 's') + ' / ' : '') +
        records.length + ' matching permitted ' + (collection === 'demo-recipes' ? 'recipe' : 'launch variant') +
        (records.length === 1 ? '' : 's') + '. ' +
        (browsePermitted ? 'Personal owner/hide filters ignored in this view.' : 'Saved visibility preferences apply.')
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
  viewButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      view = button.dataset.discoveryView;
      applyView();
      try {
        localStorage.setItem(viewKey, view);
        preferenceError.hidden = true;
      } catch (error) {
        preferenceError.hidden = false;
        preferenceError.textContent = 'This view is active, but your preference could not be saved for next time.';
      }
    });
  });
  applyView();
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
