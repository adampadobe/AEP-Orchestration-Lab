(function (root) {
  'use strict';
  const config = root.LabDemoRecipe;
  if (!config?.presentation?.brand) throw new Error('Recipe presentation is missing.');
  const { brand } = config.presentation;
  function text(selector, value) {
    document.querySelectorAll(selector).forEach(element => { element.textContent = value; });
  }
  function apply() {
    document.documentElement.lang = brand.locale || 'en';
    document.title = brand.name + (config.presentation.recipeId === 'loyalty.v1' ? ' | Loyalty' : ' | Decisioning');
    document.body.classList.remove('jet2-loyalty-page');
    document.body.classList.add('demo-recipe-page');
    document.querySelector('link[href^="jet2-loyalty-demo.css"]')?.remove();
    document.querySelectorAll('img[src*="jet2-loyalty/"],img[src*="tui-decisioning-assets/tui-logo"]').forEach(image => {
      if (brand.logoUrl) { image.src = brand.logoUrl; image.alt = brand.name; }
      else { const name = document.createElement('strong'); name.textContent = brand.name; image.replaceWith(name); }
    });
    document.querySelectorAll('[data-demo-env-strip-title]').forEach(mount => {
      mount.dataset.demoEnvStripTitle = brand.name + (config.presentation.recipeId === 'loyalty.v1' ? ' Loyalty' : ' Decisioning');
      mount.dataset.demoEnvStripDisclaimer = 'Branded browser preview. Private setup and runtime acceptance are separate. No enrollment, delivery or reward issuance is implied.';
    });
    text('.tui-lab-brand .eyebrow,.tui-lab-header .eyebrow', 'CUSTOMER EXPERIENCE');
    text('.tui-lab-brand h1,.tui-lab-header h1', brand.name);
    text('.tui-live-actions:not(.loyalty-header) .tui-lab-brand > span', brand.name + ' Loyalty');
    text('#hero-banner h1', brand.name + ' Loyalty');
    text('#hero-banner p', 'Your challenges and personalised offers, reported by Adobe.');
    text('.loyalty-phone-status span:last-child,.loyalty-web-utility span:first-child,.loyalty-web-footer strong', brand.name);
    text('.loyalty-home-hello > span', 'Welcome');
    text('#loyaltyHomeName', 'Your rewards');
    text('#loyaltyHomeAvatar', brand.name.charAt(0));
    text('.loyalty-balance-row:first-child > span:first-child', 'Your next moment');
    text('.loyalty-balance-row:first-child > span:last-child', 'Illustrative preview');
    text('.loyalty-balance-amount', 'Explore your rewards');
    text('.loyalty-balance-row:last-child > span:first-child', 'Discover what is available');
    text('.loyalty-rewards-teaser b', 'Make more of every moment');
    text('.loyalty-app-section-title:first-of-type', 'Discover more');
    document.querySelector('.loyalty-app-list')?.replaceChildren();
    text('.loyalty-app-note', 'Preview only. Profile attributes do not enroll a member. Only Adobe state confirms progress; no native app, email or reward delivery is implied.');
    text('.loyalty-summary-amount,.loyalty-ticket b', 'Your rewards');
    text('.loyalty-ticket small', 'Explore your customer experience');
    text('#loyaltyPrizeDrawTitle', 'Your next rewarding moment');
    text('.loyalty-web-wordmark > span,.loyalty-web-member', brand.name + ' Rewards');
    text('.loyalty-web-products', 'Discover your challenges and rewards');
    text('.loyalty-web-eyebrow,.loyalty-web-footer > span:first-of-type', 'YOUR EXPERIENCE. YOUR REWARDS.');
    text('.loyalty-web-hero h2', 'More to look forward to.');
    text('.site-browser-address', brand.name + ' / preview');
    text('.site-utility,.site-nav > span', 'Customer experience preview');
    text('.app-header > span,.app-welcome > p', 'Your customer experience, previewed');
    text('.app-welcome > .eyebrow', brand.name);
    document.querySelector('.site-inspiration')?.remove();
    document.querySelector('.app-shortcuts')?.remove();
    document.querySelectorAll('[data-app-action="My trips"]').forEach(button => {
      button.dataset.appAction = 'Explore';
      button.textContent = 'Explore';
      button.setAttribute('aria-label', 'Explore');
    });
    document.querySelectorAll('[data-phone-preview]').forEach(button => {
      if (/holiday|booking|destination/i.test(button.dataset.phonePreview)) {
        button.dataset.phonePreview = 'Explore';
        const label = [...button.childNodes].find(node => node.nodeType === 3 && node.textContent.trim());
        if (label) label.textContent = 'Explore';
      }
    });
    document.querySelectorAll('.loyalty-web-utility > span:not(:first-child)').forEach(element => element.remove());
    text('#signals-title', 'Scenario signals');
    text('.signals-pane .eyebrow', '01 / PROFILE SIGNALS');
    text('#decision-title', 'Local scenario simulation');
    text('#ranking-title', 'Local objective ladder');
    text('#tab-email', 'Email preview');
    text('#tab-mobile', 'Mobile preview');
    const fictional = document.querySelector('.fictional-drawer');
    if (fictional) fictional.hidden = true;
    document.querySelector('#scenario-pills')?.setAttribute('aria-label', 'Local scenario simulations');
    document.querySelectorAll('.mapping-details p').forEach(element => {
      if (element.id !== 'catalog-stats') element.textContent =
        'Supported profile adapters use existing reviewed fields. Local rules are simulations, not evidence of live strategy selection or configured Adobe resources.';
    });
    const preview = document.getElementById('loyaltyMobilePreview');
    if (preview) {
      preview.setAttribute('aria-label', brand.name + ' mobile browser preview');
      preview.hidden = config.channel === 'web';
      document.getElementById('loyaltyWebPreview').hidden = config.channel !== 'web';
      document.querySelectorAll('[data-loyalty-preview]').forEach(button => {
        button.disabled = true;
        button.title = 'Channel switching becomes available after exact private setup is resolved.';
        button.setAttribute('aria-pressed', String(button.dataset.loyaltyPreview === config.channel));
      });
    }
    document.getElementById('loyaltyWebPreview')?.setAttribute('aria-label', brand.name + ' web preview');
    document.querySelector('.phone-frame')?.setAttribute('aria-label', brand.name + ' mobile browser preview');
  }
  document.addEventListener('DOMContentLoaded', apply, { once: true });
})(window);
