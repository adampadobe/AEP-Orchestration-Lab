(function () {
  'use strict';

  var results = document.getElementById('gmailToolsResults');
  var status = document.getElementById('gmailToolsStatus');
  var tools = [
    { href: 'gmail-engagement.html', label: 'Inbox automation',
      description: 'Open the existing demo inbox controls, preview and manual review. Scheduled engagement and automated link actions remain disabled.' },
    { href: 'gmail-diagnostics.html', label: 'Diagnostics',
      description: 'Open the existing manual Google sign-in and Gmail connection test. No test runs until you explicitly start it.' },
  ];

  function render() {
    results.replaceChildren();
    var nav = window.AepLabNav;
    if (!nav) return;
    var state = nav.getInventoryState();
    if (!nav.findDestination('gmail-tools.html') && state.status !== 'ready') {
      status.textContent = state.status === 'error'
        ? state.error : 'Loading permitted Gmail tools...';
      return;
    }
    tools.forEach(function (tool) {
      var destination = nav.findDestination(tool.href);
      if (!destination || !nav.isEligible(destination)) return;
      var card = document.createElement('article');
      card.className = 'demo-discovery-card';
      var heading = document.createElement('h3');
      heading.className = 'demo-discovery-entry-heading';
      var icon = document.createElement('span');
      icon.className = 'demo-discovery-entry-icon demo-discovery-entry-icon--brand';
      icon.setAttribute('aria-hidden', 'true');
      var image = document.createElement('img');
      image.className = 'demo-discovery-entry-brand';
      image.src = 'images/gmail.png';
      image.alt = '';
      image.width = 48;
      image.height = 48;
      icon.appendChild(image);
      heading.append(icon, document.createTextNode(tool.label));
      var description = document.createElement('p');
      description.textContent = tool.description;
      var link = document.createElement('a');
      link.href = destination.href;
      link.className = 'btn btn-primary';
      link.textContent = 'Open ' + tool.label;
      link.addEventListener('click', function (event) {
        var current = nav.findDestination(tool.href);
        if (!current || !nav.isEligible(current)) {
          event.preventDefault();
          render();
        }
      });
      card.append(heading, description, link);
      results.appendChild(card);
    });
    status.textContent = results.childElementCount
      ? 'Choose a permitted tool. No Gmail action runs on this page.'
      : 'No Gmail tools are currently visible for this access mode and your visibility settings.';
  }

  window.addEventListener('aep-lab-nav-updated', render);
  render();
})();
