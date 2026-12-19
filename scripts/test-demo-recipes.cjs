'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildRecipeFiles, publicConfig, recipeFileSlug } = require('../functions/demoRecipeGeneration');
const { buildNavEntry } = require('../functions/brandScraperProfileViewerDemo');
const fixtures = require('./fixtures/demo-recipes.json');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('dedicated creation retains the Demo recipes navigation identity without adding a new inventory', () => {
  const nav = require('../web/profile-viewer/aep-lab-nav-data.js');
  const records = nav.create([], []);
  for (const query of ['', '?recipe=loyalty.v1', '?recipe=decisioning.v1', '?recipe=unsupported']) {
    assert.equal(nav.find(records, 'demo-recipe-create.html' + query).id, 'demo-recipes');
  }
  assert.equal(nav.find(records, 'other-create.html?recipe=loyalty.v1'), null);
});

test('generated navigation preserves private revision references and globally scoped variant identities', async () => {
  const nav = require('../web/profile-viewer/aep-lab-nav-data.js');
  const recipe = publicConfig(fixtures[0], { instanceId: '00000000-0000-4000-8000-000000000001', revision: 3 });
  const entries = ['first-brand', 'second-brand'].map(fileSlug => buildNavEntry({
    fileSlug, record: { customerName: recipe.presentation.brand.name }, sandbox: 'fixture', scrapeId: 'fixture', recipe,
  }));
  assert.equal(entries[0].revision, 3);
  assert.equal(entries[0].brand, recipe.presentation.brand.name);
  assert.equal(new Set(entries.flatMap(entry => entry.variants.map(variant => variant.id))).size, 4);
  assert.ok(entries.every(entry => entry.variants.every(variant => variant.id.startsWith(entry.id + '-'))));
  const destinations = nav.create([], entries).filter(record => record.subtype === 'demo');
  assert.equal(destinations.length, 4, 'Repeated primary variant is deduplicated');
  assert.equal(destinations[0].revision, 3);
  assert.equal(destinations[0].channel, 'web');
  assert.match(destinations[0].label, /\(web\)/);
});

test('config-only recipes retain shared engines, paired URLs and isolated revision assets', () => {
  for (const [index, presentation] of fixtures.entries()) {
    const result = buildRecipeFiles({ presentation, fileSlug: 'fixture-' + index });
    const web = result.files[0].content.toString(), mobile = result.files[1].content.toString();
    assert.equal(result.files[0].name, `fixture-${index}-demo.html`);
    assert.equal(result.files[1].name, `fixture-${index}-mobile-demo.html`);
    for (const html of [web, mobile]) {
      assert.equal((html.match(/data-demo-env-strip-mount="site-clone-shell"/g) || []).length, 1);
      assert.match(html, /shared\/env-bar\.js/);
      assert.match(html, /aep-profile-drawer\.js/);
      assert.match(html, /shared\/demo-recipe-config/);
      assert.ok(html.indexOf('lab-demo-setup.css') < html.indexOf('href="aep-theme.css'));
      assert.doesNotMatch(html, /window\.LoyaltyDemoConfig = \{/);
      assert.doesNotMatch(html, /window\.envBarConfig = \{/);
      assert.match(html, /<base href="\/profile-viewer\/">/);
    }
    assert.match(read('web/profile-viewer/shared/demo-recipe-config.js'), /firestoreListen: false/);
    assert.match(web, /"channel":"web"/);
    assert.match(mobile, /"channel":"mobile"/);
    assert.match(result.assetsDir, /recipe-v1-[0-9a-f]{20}$/);
    assert.ok(result.files.every(file => !file.name.endsWith('demo.js')));
    if (presentation.scenario.adapter === 'travel-hospitality.v1') {
      assert.match(web, /cp-decisioning-model\.js/);
      assert.match(result.files.find(file => file.name.endsWith('/decisioning.html')).content.toString(), /cp-decisioning-model\.js/);
    }
  }
});

test('public artifacts cannot contain private bindings and inline brand values are script-safe', () => {
  const presentation = { ...fixtures[0], brand: { name: '</script><script>unexpected()</script>' } };
  const result = buildRecipeFiles({ presentation, fileSlug: 'escaped-brand' });
  assert.doesNotMatch(result.files[0].content.toString(), /<script>unexpected\(\)<\/script>/);
  assert.throws(() => buildRecipeFiles({ fileSlug: 'private', presentation: { ...fixtures[0], bindings: { owner: 'not-public' } } }), /unsupported/i);
  const first = buildRecipeFiles({ fileSlug: 'revision', presentation: fixtures[0],
    reference: { instanceId: '00000000-0000-4000-8000-000000000001', revision: 1 } });
  const second = buildRecipeFiles({ fileSlug: 'revision', presentation: fixtures[0],
    reference: { instanceId: '00000000-0000-4000-8000-000000000001', revision: 2 } });
  assert.notEqual(first.assetsDir, second.assetsDir);
  assert.notEqual(first.prefix, second.prefix);
  assert.equal(first.files[0].name, second.files[0].name);
  assert.ok(first.files.some(file => file.name === first.assetsDir + '/web.html'));
  assert.ok(second.files.some(file => file.name === second.assetsDir + '/mobile.html'));
  assert.throws(() => buildRecipeFiles({ fileSlug: '../escape', presentation: fixtures[0] }), /slug/);
});

test('binding revision edits keep exact instance placement URLs stable without sharing another instance', () => {
  const reference = { instanceId: '00000000-0000-4000-8000-000000000001', revision: 1 };
  const first = recipeFileSlug('fixture', publicConfig(fixtures[0], reference));
  const next = recipeFileSlug('fixture', publicConfig(fixtures[0], { ...reference, revision: 2 }));
  const separate = recipeFileSlug('fixture', publicConfig(fixtures[0], {
    instanceId: '00000000-0000-4000-8000-000000000002', revision: 1,
  }));
  assert.equal(first, next);
  assert.notEqual(first, separate);
  const web = buildRecipeFiles({ presentation: fixtures[0], reference, fileSlug: first }).files[0].content.toString();
  assert.match(web, new RegExp('"pagePath":"/profile-viewer/' + first + '-demo.html"'));
});

test('unadapted industries expose no guessed travel paths or simulated live winners', () => {
  const context = { LabDemoRecipe: { prefix: 'fixture', presentation: fixtures[2] } };
  vm.createContext(context);
  vm.runInContext(read('web/profile-viewer/shared/demo-recipe-model.js'), context);
  const model = context.DecisioningDemoModel;
  assert.deepEqual(Array.from(model.fields, field => field.path),
    ['consents.marketing.email.val', 'consents.personalize.content.val']);
  assert.equal(model.evaluate({}).offer, null);
  assert.equal(model.objectives.length, 0);
  assert.equal(model.brand.showSimulation, false);
  assert.equal(model.catalogPlan, undefined);
});

test('explicit adapters retain both legacy models without exporting legacy sandbox authoring IDs', () => {
  for (const [adapter, file, pathPrefix] of [
    ['travel-airline.v1', 'tui-decisioning-model.js', '_demoemea.airlineCustomer.'],
    ['travel-hospitality.v1', 'cp-decisioning-model.js', '_demoemea.hotel.'],
  ]) {
    const context = { LabDemoRecipe: { prefix: 'fixture', presentation: { ...fixtures[1],
      scenario: { industry: 'travel', adapter } } } };
    vm.createContext(context);
    vm.runInContext(read('web/profile-viewer/' + file), context);
    vm.runInContext(read('web/profile-viewer/shared/demo-recipe-model.js'), context);
    assert.ok(context.DecisioningDemoModel.fields.some(field => field.path.startsWith(pathPrefix)));
    assert.equal(context.DecisioningDemoModel.catalogPlan, undefined);
    assert.equal(context.DecisioningDemoModel.tags, undefined);
    assert.equal(context.DecisioningDemoModel.brand.requiredSandbox, undefined);
  }
});

test('Loyalty product adapter honours real SKU include/exclude and keeps legacy defaults', () => {
  const model = require('../web/profile-viewer/lloyds-loyalty-model.js');
  const spend = { goal: 20, currency: 'GBP', variables: {} };
  assert.equal(model.spendPurchaseSku(spend), 'LOYALTY-SPEND-DEMO-10');
  assert.equal(model.spendPurchaseSku(spend, 'GBP', 10, [], []), null);
  assert.equal(model.spendPurchaseSku(spend, 'GBP', 10, [], fixtures[0].scenario.products), 'DEMO-RETAIL-10');
  assert.equal(model.spendPurchaseSku({ ...spend, variables: { include: { valuesSet: ['OTHER'] } } },
    'GBP', 10, [], fixtures[0].scenario.products), null);
  assert.equal(model.spendPurchaseSku({ ...spend, variables: { exclude: { valuesSet: ['DEMO-RETAIL-10'] } } },
    'GBP', 10, [], fixtures[0].scenario.products), null);
});

test('profile adapter refuses an unregistered industry path instead of defaulting to travel', () => {
  const adapter = require('../web/profile-viewer/tui-decisioning-profile.js');
  assert.throws(() => adapter.industry({ path: '_tenant.retailCustomer.unreviewedField' }), /No supported/);
  assert.equal(adapter.industry({ path: '_tenant.hotel.bookingDetails.checkInDate' }), 'travel');
  assert.equal(adapter.industry({ path: 'consents.marketing.email.val' }), 'generic');
});

test('recipe boot never fetches private setup while signed out or for an unbound preview', async () => {
  const harness = await recipeHarness({});
  harness.authChange(null);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(harness.requests.length, 0);
  assert.match(harness.status.textContent, /Sign in/);
  harness.setUser({ uid: 'fixture-user' });
  harness.authChange(harness.user());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(harness.requests.length, 0);
  assert.match(harness.status.textContent, /Save reviewed bindings/);
  assert.throws(() => harness.context.DemoRecipeRuntime.assertContext(), /exact authorised/);
});

test('signout discards an in-flight private instance response before loading any engine', async () => {
  const reference = { instanceId: '00000000-0000-4000-8000-000000000001', revision: 1 };
  const harness = await recipeHarness(reference);
  harness.setUser({ uid: 'fixture-user' });
  harness.authChange(harness.user());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(harness.requests.length, 1);
  assert.match(harness.requests[0].url, /sandbox=fixture-sandbox/);
  harness.setUser(null);
  harness.authChange(null);
  harness.requests[0].resolve({ ok: true, json: async () => ({ ok: true,
    instance: { ...reference, presentation: fixtures[0], bindings: {} } }) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(harness.appended.length, 0);
  assert.match(harness.status.textContent, /Sign in/);
  assert.throws(() => harness.context.DemoRecipeRuntime.assertContext(), /exact authorised/);
});

async function recipeHarness(reference) {
  let user = null, authChange;
  const requests = [], appended = [], status = { textContent: '' };
  const auth = { get currentUser() { return user; }, onAuthStateChanged: callback => { authChange = callback; } };
  const context = {
    LabDemoRecipe: { ...reference, presentation: fixtures[0] },
    envBar: { ready: async () => {} }, envBarConfig: { decisioning: {} },
    SiteCloneDecisioningBoot: { setRunAction() {} },
    AepGlobalSandbox: { getSandboxName: () => 'fixture-sandbox' },
    AepLabSandboxSync: { getAuthHeaders: async () => ({}) }, firebase: { auth: () => auth },
    document: { getElementById: id => id === 'loyaltyStatus' ? status : null,
      body: { append: element => appended.push(element) } },
    addEventListener() {}, console: { error() {} },
    fetch: url => new Promise(resolve => requests.push({ url, resolve })),
    URLSearchParams, AbortSignal,
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(read('web/profile-viewer/shared/demo-recipe-core.js'), context);
  await new Promise(resolve => setImmediate(resolve));
  return { context, status, requests, appended, user: () => user,
    setUser: value => { user = value; }, authChange: value => authChange(value) };
}
