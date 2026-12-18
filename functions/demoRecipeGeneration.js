'use strict';

const { createHash } = require('node:crypto');
const { validatePresentation } = require('./demoRecipeContract');
const { templates } = require('./demoRecipeTemplates.json');

const escapeHtml = value => String(value).replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const scriptJson = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

function publicConfig(presentation, reference) {
  const normalized = validatePresentation(presentation);
  const config = { presentation: normalized };
  if (reference) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reference.instanceId || '') ||
        !Number.isInteger(reference.revision) || reference.revision < 1) {
      throw new Error('A recipe reference requires an instanceId and positive integer revision.');
    }
    config.instanceId = reference.instanceId;
    config.revision = reference.revision;
  }
  return config;
}

function recipeFileSlug(baseSlug, config) {
  const instanceKey = createHash('sha256').update(scriptJson({
    presentation: config.presentation, instanceId: config.instanceId || 'preview',
  })).digest('hex').slice(0, 16);
  return baseSlug.slice(0, 45) + '-recipe-' + instanceKey;
}

function renderShell({ config, prefix, channel = 'web', visualiserHref, pagePath }) {
  const { presentation } = config;
  const loyalty = presentation.recipeId === 'loyalty.v1';
  let html = templates[loyalty ? 'loyalty' : 'decisioning'];
  html = html.replace(/jet2Loyalty|tuiDecisioning/g, prefix);
  html = html.replace(/<title>[\s\S]*?<\/title>/, '<title>' + escapeHtml(presentation.brand.name) + ' | ' +
    (loyalty ? 'Loyalty' : 'Decisioning') + '</title>');
  // The canonical shell owns DOM only; instance adapters own all configuration.
  html = html.replace(/window\.LoyaltyDemoConfig = \{[\s\S]*?\n    \};\n/, '');
  html = html.replace(/window\.envBarConfig = \{[\s\S]*?\n    \};/, '');
  html = html.replace("var channel=new URLSearchParams(location.search).get('channel');",
    "var channel=new URLSearchParams(location.search).get('channel')||window.LabDemoRecipe.channel;");
  if (presentation.scenario.adapter === 'travel-hospitality.v1') {
    html = html.replace(/src="tui-decisioning-model\.js[^"]*"/, 'src="cp-decisioning-model.js?v=recipe-v1"');
  }
  if (!loyalty) html = html.replace(/src="tui-decisioning-visualiser\.html[^"]*"/,
    'src="' + escapeHtml(visualiserHref) + '"');
  html = html.replace('</head>', '<script>window.LabDemoRecipe=' +
    scriptJson({ ...config, prefix, channel, pagePath }) + ';</script>\n' +
    '<script src="shared/demo-recipe-presentation.js?v=recipe-v1"></script>\n</head>');
  html = html.replace(/(<script src="(?:lloyds-loyalty-model|tui-decisioning-model|cp-decisioning-model)\.js[^"]*"><\/script>)/,
    '$1\n<script src="shared/demo-recipe-model.js?v=recipe-v1"></script>');
  html = html.replace('<script src="shared/env-bar.js',
    '<script src="shared/demo-recipe-config.js?v=recipe-v1"></script>\n<script src="shared/env-bar.js');
  html = html.replace('<link rel="stylesheet" href="aep-theme.css',
    '<link rel="stylesheet" href="shared/demo-recipe.css?v=recipe-v1">\n' +
    '<link rel="stylesheet" href="lab-demo-setup.css?v=recipe-v1">\n<link rel="stylesheet" href="aep-theme.css');
  return html.replace('<head>', '<head>\n<base href="/profile-viewer/">');
}

function renderVisualiser(config) {
  let html = templates.visualiser.replace('<head>', '<head>\n<base href="/profile-viewer/">');
  if (config.presentation.scenario.adapter === 'travel-hospitality.v1') {
    html = html.replace(/src="tui-decisioning-model\.js[^"]*"/, 'src="cp-decisioning-model.js?v=recipe-v1"');
  }
  html = html.replace('</head>', '<script>window.LabDemoRecipe=' + scriptJson(config) +
    ';</script>\n<script src="shared/demo-recipe-presentation.js?v=recipe-v1"></script>\n</head>');
  return html.replace(/(<script src="(?:tui-decisioning-model|cp-decisioning-model)\.js[^"]*"><\/script>)/,
    '$1\n<script src="shared/demo-recipe-model.js?v=recipe-v1"></script>');
}

function buildRecipeFiles({ presentation, reference, fileSlug }) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(fileSlug || '') || fileSlug.length > 80) {
    throw new Error('A safe demo file slug is required.');
  }
  const config = publicConfig(presentation, reference);
  const digest = createHash('sha256').update(scriptJson(config)).digest('hex').slice(0, 20);
  const assetsDir = `${fileSlug}-demo-assets/recipe-v1-${digest}`;
  const prefix = 'recipe' + createHash('sha256').update(fileSlug + digest).digest('hex').slice(0, 16);
  const visualiserHref = `${assetsDir}/decisioning.html`;
  const text = (name, value, contentType = 'text/html; charset=utf-8') =>
    ({ name, content: Buffer.from(value, 'utf8'), contentType });
  const web = renderShell({ config, prefix, channel: 'web', visualiserHref: visualiserHref + '?recipe=1',
    pagePath: `/profile-viewer/${fileSlug}-demo.html` });
  const mobile = renderShell({ config, prefix, channel: 'mobile', visualiserHref: visualiserHref + '?recipe=1',
    pagePath: `/profile-viewer/${fileSlug}-mobile-demo.html` });
  const files = [
    text(`${fileSlug}-demo.html`, web),
    text(`${fileSlug}-mobile-demo.html`, mobile),
    text(`${assetsDir}/web.html`, web),
    text(`${assetsDir}/mobile.html`, mobile),
    text(`${assetsDir}/presentation.json`, JSON.stringify(config, null, 2) + '\n', 'application/json'),
  ];
  if (config.presentation.recipeId === 'decisioning.v1') {
    files.push(text(visualiserHref, renderVisualiser({ ...config, prefix })));
  }
  return { files, config, assetsDir, prefix, digest };
}

module.exports = { buildRecipeFiles, publicConfig, recipeFileSlug, renderShell, renderVisualiser };
