(function (root) {
  'use strict';

  function mount() {
    const mounts = document.querySelectorAll('[data-loyalty-header-mount]');
    if (!mounts.length) return;
    const brand = root.LabDemoRecipe?.presentation?.brand || root.LoyaltyDemoConfig?.brand;
    if (!brand || typeof brand.name !== 'string' || !brand.name.trim()) {
      throw new Error('Loyalty header requires a configured brand name.');
    }
    if (brand.logoUrl) {
      const url = new URL(brand.logoUrl, document.baseURI);
      if (!['https:', 'http:'].includes(url.protocol) ||
          (url.protocol === 'http:' && url.origin !== new URL(document.baseURI).origin)) {
        throw new Error('Loyalty header logo must use HTTPS or a local asset.');
      }
    }
    mounts.forEach(host => {
      if (host.dataset.loyaltyHeaderMounted === 'true') return;
      host.classList.add('tui-live-actions', 'loyalty-header');
      host.setAttribute('aria-label', 'Loyalty preview');
      const identity = document.createElement('div');
      identity.className = 'loyalty-header-brand';
      if (brand.logoUrl) {
        const logo = document.createElement('img');
        logo.className = 'loyalty-header-logo';
        logo.src = brand.logoUrl;
        logo.alt = brand.name;
        identity.append(logo);
      } else {
        const name = document.createElement('strong');
        name.className = 'loyalty-header-wordmark';
        name.textContent = brand.name;
        identity.append(name);
      }
      const label = document.createElement('span');
      label.className = 'loyalty-header-label';
      label.textContent = 'Loyalty lab';
      identity.append(label);
      const channels = document.createElement('div');
      channels.className = 'loyalty-preview-switch';
      channels.setAttribute('role', 'group');
      channels.setAttribute('aria-label', 'Preview channel');
      for (const [channel, title, target] of [
        ['mobile', 'Mobile app', 'loyaltyMobilePreview'],
        ['web', 'Web page', 'loyaltyWebPreview'],
      ]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.loyaltyPreview = channel;
        button.textContent = title;
        button.setAttribute('aria-pressed', String(channel === 'mobile'));
        button.setAttribute('aria-controls', target);
        channels.append(button);
      }
      // The engine alone owns switching and the original live preview mounts.
      host.replaceChildren(identity, channels);
      host.dataset.loyaltyHeaderMounted = 'true';
    });
  }

  root.LoyaltyHeader = { mount };
  mount();
})(window);
