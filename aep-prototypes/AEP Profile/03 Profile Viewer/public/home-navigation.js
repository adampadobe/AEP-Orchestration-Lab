/** Workflow composition references shared destinations, never copied labels/access rules. */
(function () {
  'use strict';
  var workflows = [
    { title: 'Profiles and events', description: 'Generate a test profile, explicitly send an event and inspect the profile.',
      destinations: ['profile-generation.html', 'event-tool.html', 'index.html'] },
    { title: 'Snowflake profiles', description: 'Check the connection before generating or inspecting CRM data.',
      destinations: ['profile-generation-snowflake.html'] },
    { title: 'Live Decisioning', description: 'Review the catalogue before explicitly evaluating an Edge experience.',
      destinations: ['decisioning-catalog.html', 'content-decision-live-edge.html'] },
    { title: 'Discover and create', description: 'Browse instances, reusable presenters or canonical recipes. Creation uses the existing branding flow.',
      destinations: ['demo-discovery.html?collection=customer-demos', 'demo-discovery.html?collection=reusable-experiences',
        'demo-discovery.html?collection=demo-recipes', 'brand-scraper.html'] },
  ];
  function render() {
    var root = document.getElementById('homeNavigationWorkflows');
    if (!root || !window.AepLabNav) return;
    root.replaceChildren();
    workflows.forEach(function (workflow) {
      var records = workflow.destinations.map(function (href) { return window.AepLabNav.findDestination(href); })
        .filter(function (record) { return record && window.AepLabNav.isEligible(record); });
      if (!records.length) return;
      var card = document.createElement('article');
      card.className = 'home-paths__card';
      if (records.some(function (record) { return !record.allowWorkspace; })) {
        card.setAttribute('data-home-sandbox-path', '');
        card.hidden = !window.AepAccessScope?.hasExplicitMode() ||
          window.AepAccessScope.getScope().mode !== 'sandbox';
      }
      var title = document.createElement('h4');
      title.textContent = workflow.title;
      var description = document.createElement('p');
      description.textContent = workflow.description;
      var nav = document.createElement('nav');
      nav.setAttribute('aria-label', workflow.title);
      records.forEach(function (record) {
        var link = document.createElement('a');
        link.href = record.href;
        link.textContent = record.label;
        nav.appendChild(link);
      });
      card.append(title, description, nav);
      root.appendChild(card);
    });
  }
  window.addEventListener('aep-lab-nav-updated', render);
  window.addEventListener('aep-deferred-dashboard-mounted', render);
  render();
})();
