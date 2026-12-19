'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const base = path.resolve(__dirname, '../web/profile-viewer');
const source = fs.readFileSync(path.join(base, 'shared/loyalty-header.js'), 'utf8');

class Element {
  constructor(tag) {
    this.tagName = tag;
    this.dataset = {};
    this.attributes = {};
    this.children = [];
    this.listeners = {};
    this.classList = { add() {} };
  }
  append(...children) {
    children.forEach(child => {
      if (child.parent) child.parent.children = child.parent.children.filter(node => node !== child);
      child.parent = this;
      this.children.push(child);
    });
  }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  before(node) {
    node.parent = this.parent;
    this.parent.children.splice(this.parent.children.indexOf(this), 0, node);
  }
  after(node) {
    if (node.parent) node.parent.children = node.parent.children.filter(child => child !== node);
    node.parent = this.parent;
    this.parent.children.splice(this.parent.children.indexOf(this) + 1, 0, node);
  }
}

function harness(brand, recipe) {
  const host = new Element('header');
  const window = { LoyaltyDemoConfig: { brand }, LabDemoRecipe: recipe };
  const document = {
    baseURI: 'https://fixture.test/profile-viewer/demo.html',
    createElement: tag => new Element(tag),
    querySelectorAll: () => [host],
  };
  const context = vm.createContext({ window, document, URL,
    fetch() { throw new Error('Header must not send requests.'); } });
  vm.runInContext(source, context);
  return { host, window, document, context };
}

test('all existing shells mount before the loader and preserve operational templates', () => {
  for (const [brand, expected] of [['lloyds', 'Lloyds'], ['jet2', 'Jet2holidays'], ['qatar', 'Qatar Airways']]) {
    const html = fs.readFileSync(path.join(base, brand + '-loyalty-demo.html'), 'utf8');
    assert.equal((html.match(/data-loyalty-header-mount/g) || []).length, 1);
    assert.ok(html.indexOf('src="shared/loyalty-header.js') < html.indexOf('src="shared/env-bar.js'));
    assert.ok(html.indexOf('href="shared/loyalty-header.css') < html.indexOf('href="aep-theme.css'));
    assert.doesNotMatch(html, /id="loyaltyLocationToggle"|id="loyaltyLocationPanel"|data-loyalty-preview=/);
    const template = html.match(/<template id="loyaltyDemoActionsTemplate">([\s\S]*?)<\/template>/)[1];
    for (const id of ['loyaltyRun', 'loyaltyRefresh', 'loyaltyAbandon', 'loyaltyStatus']) {
      assert.match(template, new RegExp('id="' + id + '"'));
      assert.equal((html.match(new RegExp('id="' + id + '"', 'g')) || []).length, 1);
    }
    if (brand !== 'qatar') {
      assert.match(template, /id="loyaltyLocationEntry"/);
      assert.match(template, /id="loyaltyLocationStatus"/);
    }
    const assignment = html.match(/window\.LoyaltyDemoConfig = ([\s\S]*?);/)[1];
    const config = vm.runInNewContext('(' + assignment + ')', { window: {}, updateQatarReadiness() {} });
    const { host } = harness(config.brand);
    assert.equal(host.children[0].children[0].alt || host.children[0].children[0].textContent, expected);
    assert.equal(host.children[0].children[1].textContent, 'Loyalty lab');
    assert.equal(host.children[1].children.length, 2);
  }
});

test('shell branding defaults preserve explicitly initialized feature overrides', () => {
  for (const name of ['lloyds', 'jet2', 'qatar']) {
    const html = fs.readFileSync(path.join(base, name + '-loyalty-demo.html'), 'utf8');
    const assignment = html.match(/window\.LoyaltyDemoConfig = ([\s\S]*?);/)[1];
    const explicit = { offerPreviewMode: true, useFallbackOffers: true, usePartnerOffers: true,
      currency: 'EUR', products: [{ sku: 'fixture' }] };
    const config = vm.runInNewContext('(' + assignment + ')',
      { window: { LoyaltyDemoConfig: explicit }, updateQatarReadiness() {} });
    for (const [key, value] of Object.entries(explicit)) assert.equal(config[key], value);
    assert.ok(config.brand.name);
    const { window } = harness(config.brand, { presentation: { brand: { name: 'Validated recipe' } } });
    assert.equal(window.LoyaltyDemoConfig.brand, config.brand);
  }
});

test('validated recipe branding wins over the Jet2 source shell without private config', () => {
  const brand = { name: '<Future brand>', logoUrl: 'https://assets.example.test/logo.png' };
  const { host, window } = harness({ name: 'Jet2holidays', logoUrl: 'jet2-loyalty/logo.png' },
    { presentation: { recipeId: 'loyalty.v1', brand } });
  const logo = host.children[0].children[0];
  assert.equal(logo.alt, brand.name);
  assert.equal(logo.src, brand.logoUrl);
  assert.deepEqual(host.children[1].children.map(button => button.dataset.loyaltyPreview), ['mobile', 'web']);
  const controls = host.children[1];
  controls.children[1].setAttribute('aria-pressed', 'true');
  window.LoyaltyHeader.mount();
  assert.equal(host.children[1], controls);
  assert.equal(controls.children[1].attributes['aria-pressed'], 'true');
  assert.deepEqual(controls.children[1].listeners, {});
});

test('missing branding and unsafe logos surface configuration errors', () => {
  assert.throws(() => harness(undefined), /configured brand name/);
  for (const logoUrl of ['javascript:alert(1)', 'data:image/svg+xml,test', 'http://external.test/logo.png']) {
    assert.throws(() => harness({ name: 'Fixture', logoUrl }), /HTTPS or a local asset/);
  }
  const { host } = harness({ name: '<Fixture>' });
  assert.equal(host.children[0].children[0].textContent, '<Fixture>');
});

test('the engine binds generated controls, switches original mounts and retains sizing', () => {
  const { host, document, context } = harness({ name: 'Fixture' });
  const nodes = Object.fromEntries(['loyaltyWebWidth', 'loyaltyInspectorWidth',
    'loyaltyWebWidthValue', 'loyaltyInspectorWidthValue', 'loyaltyWebChallenge',
    'loyaltyWebOffers', 'loyaltyFeaturedTitle', 'loyaltyOfferCarousel',
    'loyaltyMobilePreview', 'loyaltyWebPreview', 'loyaltyPreviewSizing']
    .map(id => [id, new Element('div')]));
  nodes.loyaltyWebWidth.value = '960';
  nodes.loyaltyInspectorWidth.value = '380';
  const mobile = new Element('section');
  const promotion = new Element('section'), carouselControls = new Element('div');
  mobile.append(promotion, nodes.loyaltyFeaturedTitle, nodes.loyaltyOfferCarousel, carouselControls);
  const widths = {};
  const workspace = { style: { setProperty(key, value) { widths[key] = value; } } };
  document.body = new Element('body');
  document.createComment = () => new Element('comment');
  document.querySelectorAll = () => host.children[1].children;
  document.querySelector = selector => ({
    '.loyalty-promotion': promotion, '.loyalty-carousel-controls': carouselControls,
    '.loyalty-workspace': workspace,
  })[selector];
  Object.assign(context, { $: id => nodes[id], locationDemo: () => false, updateFeaturedCarousel() {} });
  const engine = fs.readFileSync(path.join(base, 'lloyds-loyalty-demo.js'), 'utf8');
  const start = engine.indexOf('  function initPreviewMode() {');
  const end = engine.indexOf('  const phoneMotion', start);
  vm.runInContext("let previewMode = 'mobile', previewMounts = [];\n" + engine.slice(start, end) +
    '\ninitPreviewMode();', context);
  nodes.loyaltyWebWidth.listeners.input();
  nodes.loyaltyInspectorWidth.listeners.input();
  const [mobileButton, webButton] = host.children[1].children;
  webButton.listeners.click();
  assert.equal(promotion.parent, nodes.loyaltyWebChallenge);
  assert.equal(nodes.loyaltyOfferCarousel.parent, nodes.loyaltyWebOffers);
  assert.equal(nodes.loyaltyMobilePreview.hidden, true);
  assert.equal(webButton.attributes['aria-pressed'], 'true');
  assert.equal(nodes.loyaltyPreviewSizing.hidden, false);
  mobileButton.listeners.click();
  assert.equal(promotion.parent, mobile);
  assert.equal(nodes.loyaltyOfferCarousel.parent, mobile);
  assert.equal(nodes.loyaltyWebPreview.hidden, true);
  assert.equal(nodes.loyaltyPreviewSizing.hidden, true);
  assert.deepEqual(widths, { '--loyalty-web-width': '960px', '--loyalty-inspector-width': '380px' });
});
