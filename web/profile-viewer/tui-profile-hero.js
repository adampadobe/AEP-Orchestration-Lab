(function (global) {
  'use strict';
  const doc = document, $ = id => doc.getElementById(id);
  const presentation = global.DemoProfileDrawer?.getPresentationConfig?.() || {};
  const model = presentation.model || global.DecisioningDemoModel || global.TuiDecisioning || {
    brand: { profileLabel: 'Customer profile' },
    profileKpis: [['propensityScore', 'Propensity'], ['loyaltyStatus', 'Loyalty status'],
      ['npsScore', 'NPS'], ['churnPrediction', 'Churn prediction']],
    fields: [{ key: 'consent', group: 'Consent', label: 'Email marketing consent' },
      { key: 'preferredMarketingChannel', group: 'Consent', label: 'Preferred channel' }],
  };
  function getSignals() {
    if (typeof presentation.getSignals === 'function') return presentation.getSignals();
    if (typeof global.TuiDecisioningDrawer?.getSignals === 'function') return global.TuiDecisioningDrawer.getSignals();
    const profile = global.DemoProfileDrawer?.getLastLookedUpProfile();
    return profile ? { ...profile, consent: profile.marketingConsent } : null;
  }
  const kpiFields = model.profileKpis || [['score', 'Propensity'], ['points', 'Loyalty points'], ['booking', 'Journey stage'], ['intent', 'Shopping intent']];
  const contactFields = [['Email', 'Email'], ['Phone', 'Phone']];
  if (!model.fields.some(field => field.group === 'Loyalty' && field.key === 'loyaltyId')) {
    contactFields.push(['LoyaltyId', 'Loyalty ID']);
  }
  contactFields.push(['City', 'City']);
  let selectTab = () => {};
  function classic() {
    try {
      const mode = new URLSearchParams(location.search).get('tuiDrawer');
      if (mode) localStorage.setItem('tuiProfileDrawerLayout', mode === 'classic' ? 'classic' : 'hero');
      return localStorage.getItem('tuiProfileDrawerLayout') === 'classic';
    } catch (error) { console.warn('Drawer preference unavailable', error); return false; }
  }
  const text = id => {
    const value = $(id)?.textContent?.trim();
    return !value || ['Unknown', '\u2014'].includes(value)
      ? (getSignals() ? 'Not set' : 'Not loaded') : value;
  };
  function el(tag, value, cls) {
    const node = doc.createElement(tag);
    if (value !== undefined) node.textContent = value;
    if (cls) node.className = cls;
    return node;
  }
  function render() {
    const hero = $('tuiProfileHero');
    if (!hero) return;
    const values = getSignals();
    $('tuiPhName').textContent = text('profileDrawerName');
    $('tuiPhMeta').textContent = ['profileDrawerGender', 'profileDrawerAge', 'profileDrawerCity']
      .map(text).filter(value => value !== 'Not loaded').join(' / ');
    $('tuiPhName').title = $('tuiPhName').textContent;
    $('tuiPhMeta').title = $('tuiPhMeta').textContent;
    $('tuiPhLtv').textContent = text('profileDrawerLtv');
    const avatar = $('profileDrawerAvatar');
    $('tuiPhAvatar').hidden = !avatar?.getAttribute('src');
    if (avatar?.getAttribute('src')) $('tuiPhAvatar').src = avatar.src;
    contactFields.forEach(([name]) => {
      const value = name === 'LoyaltyId' ? values?.loyaltyId : undefined;
      $('tuiPh' + name).textContent = value == null || value === ''
        ? text('profileDrawer' + name) : String(value);
    });
    $('tuiPhDesktopId').textContent = values ? text('profileDrawerDesktopId') : 'Not loaded';
    for (const field of model.fields) {
      const value = values ? values[field.key] : undefined;
      $('tuiPhSignal-' + field.key).textContent = field.key === 'loyaltyId' && values && (value == null || value === '')
        ? text('profileDrawerLoyaltyId')
        : value === undefined ? (values ? 'Not set' : 'Not loaded') : String(value);
      if (field.key === 'loyaltyId') {
        global.DemoProfileDrawer.attachIdentifierCopy($('tuiPhSignal-' + field.key), 'tuiPhSignalLoyaltyIdCopy', 'Loyalty ID');
      }
    }
    for (const [key] of kpiFields) {
      const value = values?.[key];
      $('tuiPhKpi-' + key).textContent = value === undefined ? 'Unavailable' : String(value);
    }
    for (const name of ['Sms', 'Push']) {
      const state = global.DemoProfileDrawer?.getLastLookedUpProfile()?.channels?.[name.toLowerCase()];
      $('tuiPhConsent-' + name).textContent = values
        ? state === undefined || state === null ? 'Not set / not granted' : String(state) : 'Not loaded';
    }
    if ($('tuiPhLoyaltyNotifications')) {
      $('tuiPhLoyaltyNotifications').textContent = global.TuiDecisioningDrawer?.getNotificationStatus?.() || 'Not loaded';
    }
    $('tuiPhDesktopId').title = $('tuiPhDesktopId').textContent;
    for (const [name, label] of [['Email', 'email'], ['Phone', 'phone number'], ['LoyaltyId', 'Loyalty ID']]) {
      global.DemoProfileDrawer.attachIdentifierCopy($('tuiPh' + name), 'tuiPh' + name + 'Copy', label);
    }
    global.DemoProfileDrawer.attachIdentifierCopy($('tuiPhDesktopId'), 'tuiCopyEcid', 'ECID');
    if (!values) {
      // Avoid a synthetic click: shared document click handlers treat it as an outside click.
      selectTab(0);
      doc.querySelector('.tui-copy-feedback').textContent = '';
    }
  }
  function mount() {
    const inner = doc.querySelector('#profileDrawer .aep-profile-drawer-inner');
    if (!inner || $('tuiProfileHero')) return !!inner;
    const hero = el('section', undefined, 'dph dph--compact'); hero.id = 'tuiProfileHero';
    hero.setAttribute('aria-label', model.brand?.profileLabel || 'Customer profile');
    const head = el('div', undefined, 'dph-hero'), avatar = el('img', undefined, 'dph-avatar');
    avatar.id = 'tuiPhAvatar'; avatar.alt = 'Customer profile photo'; avatar.hidden = true;
    const who = el('div', undefined, 'dph-who'), name = el('h2', 'No profile loaded'), meta = el('p');
    name.id = 'tuiPhName'; meta.id = 'tuiPhMeta'; who.append(name, meta);
    const line = el('div', undefined, 'tui-ecid-line'), ecid = el('span', 'Not loaded');
    ecid.id = 'tuiPhDesktopId';
    const copy = el('button', undefined, 'dph-copy'); copy.id = 'tuiCopyEcid'; copy.type = 'button';
    copy.setAttribute('aria-label', 'Copy ECID'); copy.title = 'Copy ECID';
    const icon = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 16 16'); icon.setAttribute('width', '14'); icon.setAttribute('height', '14');
    icon.setAttribute('aria-hidden', 'true');
    const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('fill', 'currentColor'); path.setAttribute('d', 'M5 1h9v11h-3v3H1V4h4V1zm1 3h5v7h2V2H6v2zM2 5v9h8V5H2z');
    icon.append(path); copy.append(icon);
    const feedback = el('span', undefined, 'tui-copy-feedback'); feedback.setAttribute('role', 'status');
    line.append(el('small', 'ECID'), ecid, copy, feedback); who.append(line);
    const ltv = el('div', undefined, 'dph-clv'), amount = el('b'); amount.id = 'tuiPhLtv';
    ltv.append(el('small', 'Lifetime value'), amount); head.append(avatar, who, ltv);
    const kpis = el('div', undefined, 'dph-kpis');
    for (const [key, label] of kpiFields) {
      const card = el('div', undefined, 'dph-card dph-kpi'), value = el('b', 'Unavailable');
      value.id = 'tuiPhKpi-' + key; card.append(el('small', label), value); kpis.append(card);
    }
    const details = el('div', undefined, 'dph-details tui-profile-sections');
    const tabs = el('div', undefined, 'dph-tabs'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', model.brand?.profileLabel || 'Customer attributes');
    details.append(tabs);
    const labels = ['Contact', ...new Set(model.fields.map(f => f.group))];
    const panels = [], buttons = [];
    function select(index, focus) {
      buttons.forEach((button, i) => {
        button.setAttribute('aria-selected', String(i === index)); button.tabIndex = i === index ? 0 : -1;
        panels[i].hidden = i !== index;
      });
      if (focus) buttons[index].focus();
    }
    labels.forEach((label, index) => {
      const button = el('button', label); button.id = 'tuiPhTab-' + index; button.type = 'button';
      button.setAttribute('role', 'tab'); button.setAttribute('aria-controls', 'tuiPhPanel-' + index);
      button.addEventListener('click', () => select(index));
      button.addEventListener('keydown', event => {
        const next = { ArrowRight: (index + 1) % labels.length, ArrowLeft: (index + labels.length - 1) % labels.length,
          Home: 0, End: labels.length - 1 }[event.key];
        if (next !== undefined) { event.preventDefault(); select(next, true); }
      });
      tabs.append(button); buttons.push(button);
      const panel = el('section', undefined, 'dph-card tui-profile-section'); panel.id = 'tuiPhPanel-' + index; panel.tabIndex = 0;
      panel.setAttribute('role', 'tabpanel'); panel.setAttribute('aria-labelledby', button.id); panels.push(panel);
      const isSignals = index > 0;
      const list = el('dl', undefined, isSignals ? 'dph-signals' : '');
      const fields = index === 0 ? contactFields
        : model.fields.filter(f => f.group === label).map(f => [f.key, f.label]);
      for (const [key, title] of fields) {
        const identifier = ['Email', 'Phone', 'LoyaltyId', 'loyaltyId'].includes(key);
        const value = el(identifier ? 'span' : 'dd', 'Not loaded');
        value.id = isSignals ? 'tuiPhSignal-' + key : 'tuiPh' + key;
        const definition = identifier ? el('dd') : value;
        if (identifier) definition.append(value);
        const pair = el(isSignals ? 'div' : 'span', undefined, isSignals ? 'dph-signal' : '');
        pair.append(el('dt', title), definition);
        if (isSignals) list.append(pair); else list.append(...pair.childNodes);
      }
      panel.append(list);
      if (label === 'Loyalty' && doc.body.classList.contains('loyalty-demo-controls')) {
        const pair = el('div', undefined, 'dph-signal'), value = el('dd', 'Not loaded');
        value.id = 'tuiPhLoyaltyNotifications'; value.setAttribute('role', 'status');
        pair.append(el('dt', 'Rewards notifications (this browser)'), value);
        list.append(pair);
      }
      if (label === 'Consent') {
        for (const channel of ['Sms', 'Push']) {
          const pair = el('div', undefined, 'dph-signal'), value = el('dd', 'Not loaded');
          value.id = 'tuiPhConsent-' + channel;
          pair.append(el('dt', channel === 'Sms' ? 'SMS marketing consent' : 'Push marketing consent'), value);
          list.append(pair);
        }
      }
      if (index === 0) {
        const reset = $('profileDrawerEcidResetWrap'); if (reset) panel.append(reset);
      }
      details.append(panel);
    });
    selectTab = select; select(0);
    hero.append(head, kpis, details); inner.prepend(hero); doc.body.classList.add('decisioning-profile-hero');
    let scheduled = false;
    const schedule = () => {
      if (!scheduled) { scheduled = true; requestAnimationFrame(() => { scheduled = false; render(); }); }
    };
    const observer = new MutationObserver(schedule);
    inner.querySelectorAll('.aep-profile-drawer-block--customer, .aep-profile-drawer-block--identity').forEach(block =>
      observer.observe(block, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['src', 'checked'] }));
    global.addEventListener('tui-profile-changed', schedule);
    global.addEventListener('aep-profile-drawer-loaded', schedule);
    global.addEventListener('aep-profile-drawer-updated', schedule);
    global.addEventListener('aep-profile-drawer-cleared', schedule);
    global.addEventListener('loyalty-notification-status-changed', schedule);
    render(); return true;
  }
  global.AepProfileDrawerHero = { mount, render };
  if (!classic()) {
    if (!mount()) {
      const observer = new MutationObserver(() => { if (mount()) observer.disconnect(); });
      observer.observe(doc.body, { childList: true, subtree: true });
    }
  }
})(window);
