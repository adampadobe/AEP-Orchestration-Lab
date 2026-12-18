(function (root) {
  'use strict';
  const config = root.LabDemoRecipe;
  if (!config || config.presentation.recipeId !== 'decisioning.v1') return;
  const reference = root.DecisioningDemoModel || root.TuiDecisioning;
  const adapter = config.presentation.scenario.adapter || 'none';
  const supported = adapter === 'travel-airline.v1' || adapter === 'travel-hospitality.v1';
  if (supported && !reference) throw new Error('The supported scenario model did not load.');
  const fields = supported ? reference.fields : [
    { key: 'emailConsent', label: 'Email marketing consent', path: 'consents.marketing.email.val', type: 'string', group: 'Consent', values: ['y', 'n', 'u'] },
    { key: 'personalize', label: 'Content personalisation', path: 'consents.personalize.content.val', type: 'string', group: 'Consent', values: ['y', 'n', 'u'] },
  ];
  const brand = config.presentation.brand;
  root.DecisioningDemoModel = {
    ...(supported ? reference : {}),
    fields, defaults: supported ? reference.defaults : { emailConsent: 'u', personalize: 'u' },
    objectives: supported ? reference.objectives : [], scenarios: supported ? reference.scenarios : [],
    demoScenarios: supported ? reference.demoScenarios : [],
    evaluate: supported ? reference.evaluate : () => ({ objective: null, offer: null, ladder: [],
      reason: 'No industry scenario adapter selected. Only actual returned decisions can supply preview content.' }),
    describe: supported ? reference.describe : () => '',
    brand: { name: brand.name, logoUrl: brand.logoUrl, prefix: config.prefix, frameId: 'tui-visualiser',
      viewName: brand.name + ' Decisioning', moment: 'customer moment', recipientLabel: 'customer',
      showSimulation: false, fullWidthWeb: true,
      catalogBoundary: 'Local scenario ranking is simulation only. Only actual AJO responses supply live preview content.' },
    catalogPlan: undefined, tags: undefined,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
