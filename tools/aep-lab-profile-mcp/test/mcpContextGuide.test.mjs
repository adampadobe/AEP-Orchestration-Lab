import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { getMcpWorkflow, listMcpContexts, recommendMcpContexts } from '../src/framework/mcpContextGuide.mjs';
import { annotationsForTool } from '../src/toolAnnotations.mjs';
import { registerMcpGuideTools } from '../src/tools/mcpGuideTools.mjs';

test('context directory exposes copy-ready unique names and URLs', () => {
  const contexts = listMcpContexts();
  assert.equal(new Set(contexts.map((context) => context.id)).size, contexts.length);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-entry').url.endsWith('/mcp/entry'), true);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-entry').toolCount, 5);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-ajo-oc-datasets').url.endsWith('/mcp/ajo-oc-datasets'), true);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-general').toolCount, 275);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-ajo-oc-datasets').toolCount, 4);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-profiles').toolCount, 23);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-decisioning').toolCount, 29);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-pdf-prep').url.endsWith('/mcp/pdf'), true);
  assert.equal(contexts.some((context) => context.id === 'aep-lab-command-centre'), false);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-weather').url.endsWith('/mcp/weather'), true);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-geo-insights').url.endsWith('/mcp/geo-insights'), true);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-geo-insights').toolCount, 4);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-commerce').url.endsWith('/mcp/commerce'), true);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-commerce').toolCount, 19);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-commerce-optimizer').url.endsWith('/mcp/commerce-optimizer'), true);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-commerce-optimizer').toolCount, 15);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-firefly').url.endsWith('/mcp/firefly'), true);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-firefly').toolCount, 17);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-creativity').url.endsWith('/mcp/creativity'), true);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-creativity').toolCount, 16);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-adobe-capabilities').url.endsWith('/mcp/adobe-capabilities'), true);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-adobe-capabilities').toolCount, 4);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-measurement-quality').url.endsWith('/mcp/measurement-quality'), true);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-measurement-quality').toolCount, 6);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-figma').url.endsWith('/mcp/figma'), true);
  assert.equal(contexts.find((context) => context.id === 'aep-lab-figma').toolCount, 16);
  assert.equal(contexts.find((context) => context.id === 'adobe-cx-coworker-gateway').access.includes('Adobe'), true);
});

test('context access and response note distinguish v2 keys from legacy v1 IMS', async () => {
  const contexts = listMcpContexts({ includeAdobe: false });
  for (const context of contexts) {
    assert.match(context.access, /Coworker v2.*X-AEP-Lab-Mcp-Key/);
    assert.match(context.access, /legacy Coworker v1.*Adobe IMS/);
  }
  for (const [id, name] of [
    ['aep-lab-general', 'lab-all'],
    ['aep-lab-decisioning', 'lab-dps'],
    ['aep-lab-commerce-optimizer', 'lab-aco'],
  ]) assert.equal(contexts.find((context) => context.id === id).coworkerConnectionName, name);

  const handlers = new Map();
  registerMcpGuideTools({ registerTool: (name, _definition, handler) => handlers.set(name, handler) });
  const result = await handlers.get('lab_mcp_contexts')({ include_adobe: false });
  const response = JSON.parse(result.content[0].text);
  assert.match(response.note, /Coworker v2.*personal sandbox-scoped X-AEP-Lab-Mcp-Key/);
  assert.match(response.note, /legacy Coworker v1.*Adobe IMS/);
  assert.match(response.note, /coworkerConnectionName.*legacy v1 names/);
  assert.match(response.note, /v2 connections by matching endpoint/);
});

test('recommender selects narrow contexts and reports cross-context work', () => {
  assert.equal(recommendMcpContexts('delete an old audience').primary.id, 'aep-lab-audiences');
  assert.equal(recommendMcpContexts('generate a profile and evaluate decisioning').crossContext, true);
  assert.equal(recommendMcpContexts('something broad').primary.id, 'aep-lab-general');
  assert.match(recommendMcpContexts('delete a campaign').hostLimitation, /cannot connect/i);
  assert.equal(recommendMcpContexts('upload a DOCX and generate a PDF').primary.id, 'aep-lab-pdf-prep');
  assert.equal(recommendMcpContexts('show the weather forecast').primary.id, 'aep-lab-weather');
  assert.equal(recommendMcpContexts('show camping gear customers around Riyadh with current weather').primary.id, 'aep-lab-geo-insights');
  assert.equal(recommendMcpContexts('inspect ACCS product inventory').primary.id, 'aep-lab-commerce');
  assert.equal(recommendMcpContexts('inspect ACO catalog view recommendations').primary.id, 'aep-lab-commerce-optimizer');
  assert.equal(recommendMcpContexts('validate Orchestrated Campaign dataset eligibility').primary.id, 'aep-lab-ajo-oc-datasets');
  assert.equal(recommendMcpContexts('generate a Firefly image').primary.id, 'aep-lab-firefly');
  assert.equal(recommendMcpContexts('apply Lightroom edits in Photoshop').primary.id, 'aep-lab-creativity');
  assert.equal(recommendMcpContexts('inspect the Adobe API scope inventory').primary.id, 'aep-lab-adobe-capabilities');
  assert.equal(recommendMcpContexts('inspect AJO loyalty challenge progress').primary.id, 'aep-lab-decisioning');
});

test('workflow plans retain confirmation gates', () => {
  const audience = getMcpWorkflow('audience_cleanup');
  assert.deepEqual(audience.contexts, ['aep-lab-audiences']);
  assert.equal(audience.steps.some((step) => /exact confirmation/i.test(step)), true);
  assert.equal(getMcpWorkflow('missing'), null);
  const cleanup = getMcpWorkflow('platform_cleanup');
  assert.deepEqual(cleanup.contexts, ['aep-lab-general']);
  assert.ok(cleanup.steps.some((step) => /immutable plan/.test(step)));
  assert.deepEqual(getMcpWorkflow('geo_insights').contexts, ['aep-lab-geo-insights']);
  assert.deepEqual(getMcpWorkflow('pdf_preparation').contexts, ['aep-lab-pdf-prep']);
  assert.deepEqual(getMcpWorkflow('commerce_demo_preparation').contexts, ['aep-lab-commerce']);
  assert.deepEqual(getMcpWorkflow('commerce_optimizer_demo_preparation').contexts, ['aep-lab-commerce-optimizer']);
  assert.deepEqual(getMcpWorkflow('firefly_image_generation').contexts, ['aep-lab-firefly']);
  assert.deepEqual(getMcpWorkflow('creative_asset_production').contexts, ['aep-lab-creativity']);
  assert.deepEqual(getMcpWorkflow('adobe_api_discovery').contexts, ['aep-lab-adobe-capabilities']);
});

test('dataset/schema cleanup recommends the governed Lab tools before Coworker', () => {
  for (const goal of ['delete dataset', 'delete schema', 'delete Frescopa datasets and schemas', 'remove the relational tables']) {
    const result = recommendMcpContexts(goal);
    assert.equal(result.primary.id, 'aep-lab-general');
    assert.equal(result.destructiveRisk, true);
  }
});

test('guide tools are closed-world and read-only', () => {
  for (const name of ['lab_mcp_contexts', 'lab_mcp_recommend_context', 'lab_mcp_workflow']) {
    assert.deepEqual(annotationsForTool(name), {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
  }
});

test('Adobe capability inventory and operational probes are read-only', () => {
  for (const name of ['adobe_api_catalog', 'ajo_suppression_addresses', 'genstudio_experience_list']) {
    const annotations = annotationsForTool(name);
    assert.equal(annotations.readOnlyHint, true);
    assert.equal(annotations.destructiveHint, false);
    assert.equal(annotations.idempotentHint, true);
  }
});

test('Commerce inspection and preview tools are read-only and apply/delete tools are governed', () => {
  for (const name of [
    'commerce_access_info',
    'commerce_capabilities',
    'commerce_store_configs',
    'commerce_catalog_summary',
    'commerce_product_search',
    'commerce_product_get',
    'commerce_category_tree',
    'commerce_category_products',
    'commerce_graphql_schema',
    'commerce_inventory_status',
    'commerce_inventory_sources',
    'commerce_product_attributes',
    'commerce_product_media',
    'commerce_graphql_query',
    'commerce_admin_change_preview',
    'commerce_admin_delete_audit',
  ]) {
    const annotations = annotationsForTool(name);
    assert.equal(annotations.readOnlyHint, true);
    assert.equal(annotations.destructiveHint, false);
    assert.equal(annotations.idempotentHint, true);
  }
  assert.equal(annotationsForTool('commerce_admin_change_apply').readOnlyHint, false);
  assert.equal(annotationsForTool('commerce_admin_change_apply').destructiveHint, false);
  assert.equal(annotationsForTool('commerce_admin_delete_apply').readOnlyHint, false);
  assert.equal(annotationsForTool('commerce_admin_delete_apply').destructiveHint, true);
});

test('Commerce Optimizer reads and previews are read-only while applies are governed', () => {
  for (const name of [
    'commerce_optimizer_access_info', 'commerce_optimizer_capabilities', 'commerce_optimizer_view_check',
    'commerce_optimizer_attribute_metadata', 'commerce_optimizer_product_search', 'commerce_optimizer_product_get',
    'commerce_optimizer_category_tree', 'commerce_optimizer_navigation', 'commerce_optimizer_recommendations',
    'commerce_optimizer_graphql_query', 'commerce_optimizer_ingestion_change_preview',
    'commerce_optimizer_ingestion_delete_audit',
  ]) {
    const annotations = annotationsForTool(name);
    assert.equal(annotations.readOnlyHint, true);
    assert.equal(annotations.destructiveHint, false);
    assert.equal(annotations.idempotentHint, true);
  }
  assert.equal(annotationsForTool('commerce_optimizer_ingestion_change_apply').readOnlyHint, false);
  assert.equal(annotationsForTool('commerce_optimizer_ingestion_change_apply').destructiveHint, false);
  assert.equal(annotationsForTool('commerce_optimizer_ingestion_delete_apply').readOnlyHint, false);
  assert.equal(annotationsForTool('commerce_optimizer_ingestion_delete_apply').destructiveHint, true);
});

test('Profile Viewer MCP page matches the deployed catalog and separates Coworker from key-based setup', () => {
  const html = readFileSync(new URL('../../../web/profile-viewer/mcp-servers.html', import.meta.url), 'utf8');
  const catalog = readFileSync(new URL('../../../web/profile-viewer/mcp-servers.js', import.meta.url), 'utf8');
  const keys = readFileSync(new URL('../../../web/profile-viewer/mcp-servers-keys.js', import.meta.url), 'utf8');

  assert.match(html, /v3\.61\.0/);
  assert.match(html, /install(?:s)? General plus eighteen focused (?:integrations|connections)/i);
  assert.match(html, /Set <strong>GitHub Repository<\/strong> to <code>adampadobe\/AEP-Orchestration-Lab-v2<\/code>/);
  assert.match(html, /<code>copilot plugin marketplace add adampadobe\/AEP-Orchestration-Lab<\/code>/);
  assert.doesNotMatch(html, /First Coworker session: call <code>lab_mcp_first_run_setup/);
  assert.match(catalog, /Complete Lab MCP · 275 tools/);
  for (const name of [
    'lab_ajo_channel_config_list', 'lab_ajo_channel_config_get',
    'lab_ajo_web_channel_list', 'lab_ajo_web_channel_preview', 'lab_ajo_web_channel_apply',
    'lab_ajo_web_channel_status', 'lab_ajo_channel_config_preview', 'lab_ajo_channel_config_apply',
    'lab_ajo_channel_config_status', 'lab_firefly_job_get', 'lab_firefly_publish_preview',
    'lab_image_publish_batch_apply',
  ]) assert.ok(html.includes(name), `${name} should be documented on the page`);
  assert.match(html, /Mobile and other-platform variants are unsupported/i);
  assert.match(html, /never automatically retry a write/i);
  assert.match(html, /mcp-servers\.js\?v=20261205-general-275/);
  for (const [pageId, contextId] of [
    ['aep-orchestration-lab-mcp', 'aep-lab-general'],
    ['aep-lab-demo-prep', 'aep-lab-demo-prep'],
    ['aep-lab-profiles', 'aep-lab-profiles'],
    ['aep-lab-decisioning', 'aep-lab-decisioning'],
    ['aep-lab-commerce-optimizer', 'aep-lab-commerce-optimizer'],
    ['aep-lab-firefly', 'aep-lab-firefly'],
  ]) {
    const entry = catalog.split(`id: '${pageId}'`)[1]?.split('\n    },')[0];
    const count = listMcpContexts().find((context) => context.id === contextId).toolCount;
    assert.ok(entry?.includes(`toolCount: ${count},`), `${pageId} toolCount should match the expected catalog`);
    assert.ok(entry?.includes(`${count} tools`), `${pageId} visible count should match the expected catalog`);
  }
  assert.doesNotMatch(catalog, /aep-lab-command-centre/);
  assert.match(catalog, /id: 'aep-lab-snowflake'/);
  assert.match(catalog, /\/mcp\/snowflake/);
  assert.match(catalog, /id: 'aep-lab-commerce'/);
  assert.match(catalog, /\/mcp\/commerce/);
  assert.match(catalog, /id: 'aep-lab-commerce-optimizer'/);
  assert.match(catalog, /\/mcp\/commerce-optimizer/);
  assert.match(catalog, /id: 'aep-lab-firefly'/);
  assert.match(catalog, /\/mcp\/firefly/);
  assert.match(catalog, /id: 'aep-lab-creativity'/);
  assert.match(catalog, /\/mcp\/creativity/);
  assert.match(catalog, /id: 'aep-lab-adobe-capabilities'/);
  assert.match(catalog, /\/mcp\/adobe-capabilities/);
  assert.match(catalog, /id: 'aep-lab-measurement-quality'/);
  assert.match(catalog, /\/mcp\/measurement-quality/);
  assert.match(catalog, /id: 'aep-lab-figma'/);
  assert.match(catalog, /\/mcp\/figma/);
  assert.match(catalog, /id: 'aep-lab-geo-insights'/);
  assert.match(catalog, /\/mcp\/geo-insights/);
  assert.match(catalog, /Focused Lab MCP · 38 tools/);
  assert.doesNotMatch(catalog, /recommended single connection/i);
  assert.match(catalog, /id: 'adobe-commerce-extensibility'/);
  assert.match(catalog, /Adobe Commerce Extensibility MCP/);
  assert.match(catalog, /@adobe-commerce\/commerce-extensibility-tools\/index\.js/);
  assert.match(catalog, /not a hosted catalog\/order operations endpoint/i);
  assert.doesNotMatch(keys, /Copy Coworker config/);
  assert.match(keys, /Copy key-based config/);
});
