(function (root) {
  'use strict';
  const config = root.LabDemoRecipe, presentation = config.presentation;
  const loyalty = presentation.recipeId === 'loyalty.v1';
  const viewName = presentation.brand.name + (loyalty ? ' Loyalty' : ' Decisioning');
  root.LoyaltyDemoConfig = loyalty ? {
    recipeId: presentation.recipeId, prefix: config.prefix, viewName,
    locale: presentation.brand.locale || 'en-GB', currency: presentation.scenario.currency || 'GBP',
    products: presentation.scenario.products || [], contentCardSurfacePage: 'current',
    homeLabel: 'Your rewards', homeAvatar: presentation.brand.name.charAt(0), locationScenario: null,
  } : undefined;
  root.envBarConfig = {
    prefix: config.prefix, variant: 'spectrum', localOverride: true, firestoreListen: false,
    features: { webPush: true, bc: false, target: false, decisioning: true },
    iframeIds: loyalty ? [] : ['tui-visualiser'],
    decisioning: { useParentDocument: loyalty, iframeId: loyalty ? undefined : 'tui-visualiser',
      manageMounts: false, mountLayoutPreset: 'generic',
      runtimeScript: 'tui-decisioning-runtime.js?v=recipe-v1', autoRunDecisioning: false, viewName,
      surfaces: [], eventTenantNamespace: '' },
    labCoreScript: 'shared/demo-recipe-core.js?v=recipe-v1',
  };
})(window);
