import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { listMcpContexts } from '../src/framework/mcpContextGuide.mjs';
import { registerFocusedDecisioningTools } from '../src/tools/index.mjs';
import { requestContext } from '../src/requestContext.mjs';
import { registerSession, deleteSession } from '../src/sessionRegistry.mjs';
import { installToolAnnotations } from '../src/toolAnnotations.mjs';
import { installUsageTelemetry } from '../src/usageTelemetry.mjs';

import {
  registerConfirmProfileGenerationTool,
  registerGenerationPrefsTools,
} from '../src/tools/generationPrefs.mjs';
import { registerFocusedAdobeCapabilityTools, registerFocusedAjoCleanupTools, registerFocusedAjoOcDatasetTools, registerFocusedCommerceOptimizerTools, registerFocusedCommerceTools, registerFocusedCreativityTools, registerFocusedDemoPrepTools, registerFocusedFigmaTools, registerFocusedFireflyTools, registerFocusedGeoInsightsTools, registerFocusedMcpGuideTools, registerFocusedMeasurementQualityTools, registerFocusedPdfTools, registerFocusedProfileTools, registerFocusedWeatherTools, registerProfileTools } from '../src/tools/index.mjs';

function registrationRecorder() {
  const names = [];
  return {
    names,
    server: {
      registerTool(name) {
        names.push(name);
      },
    },
  };
}

test('initial tools/list exposes focused change workflows equally for IMS and key sessions', async () => {
  const contexts = listMcpContexts();
  const eligibility = 'lab_decisioning_attach_offer_eligibility_preview';
  const optimizerChanges = [
    'commerce_optimizer_attribute_metadata',
    'commerce_optimizer_ingestion_change_preview',
    'commerce_optimizer_ingestion_change_apply',
    'commerce_optimizer_ingestion_delete_audit',
    'commerce_optimizer_ingestion_delete_apply',
  ];
  for (const authSource of ['ims', 'user']) {
    for (const [id, register, required] of [
      ['aep-lab-profiles', registerFocusedProfileTools, ['lab_generate_profile', 'lab_generate_profiles_batch', 'lab_batch_job_status']],
      ['aep-lab-demo-prep', registerFocusedDemoPrepTools, [
        'lab_demo_recipe_list', 'lab_demo_instance_save', 'lab_demo_instance_get',
        'lab_demo_readiness', 'lab_demo_setup_preview', 'lab_demo_setup_apply', 'lab_demo_setup_status',
        'lab_image_library_list', 'lab_image_backup_create', 'lab_image_backup_list',
        'lab_image_backup_status', 'lab_image_backup_browse',
        'lab_image_folder_create', 'lab_image_publish_batch_preview', 'lab_image_publish_batch_apply',
        'lab_image_backup_restore', 'lab_image_upload', 'lab_image_publish',
        'lab_image_replace', 'lab_image_rename', 'lab_image_operation_status',
      ]],
      ['aep-lab-decisioning', registerFocusedDecisioningTools, [
        eligibility, 'lab_batch_job_status', 'lab_ajo_loyalty_config',
        'lab_ajo_loyalty_challenge_list', 'lab_ajo_loyalty_challenge_get',
        'lab_ajo_loyalty_profile_state', 'lab_ajo_loyalty_profile_challenges',
      ]],
      ['aep-lab-commerce-optimizer', registerFocusedCommerceOptimizerTools, optimizerChanges],
      ['aep-lab-general', registerProfileTools, [
        'lab_demo_recipe_list', 'lab_demo_instance_save', 'lab_demo_instance_get',
        'lab_demo_readiness', 'lab_demo_setup_preview', 'lab_demo_setup_apply', 'lab_demo_setup_status',
        'lab_image_library_list', 'lab_image_backup_create', 'lab_image_backup_list',
        'lab_image_backup_status', 'lab_image_backup_browse',
        'lab_image_backup_restore', 'lab_image_upload', 'lab_image_publish',
        'lab_image_replace', 'lab_image_rename', 'lab_image_operation_status',
        eligibility, 'lab_batch_job_status', ...optimizerChanges,
        'lab_platform_asset_list', 'lab_platform_asset_audit', 'lab_platform_asset_delete',
        'lab_platform_cleanup_inventory', 'lab_platform_cleanup_plan',
        'lab_platform_cleanup_apply', 'lab_platform_cleanup_verify',
        'lab_ajo_oc_dataset_status', 'lab_ajo_oc_dataset_validate', 'lab_ajo_oc_dataset_preview',
        'lab_ajo_oc_dataset_apply', 'lab_ajo_oc_dataset_job_status',
        'lab_ajo_channel_config_list', 'lab_ajo_channel_config_get',
        'lab_ajo_web_channel_list', 'lab_ajo_web_channel_preview',
        'lab_ajo_web_channel_apply', 'lab_ajo_web_channel_status',
        'lab_ajo_campaign_draft_preview', 'lab_ajo_campaign_draft_apply', 'lab_ajo_campaign_draft_status', 'lab_ajo_campaign_validation',
        'lab_ajo_campaign_package_preview', 'lab_ajo_campaign_policy_preview',
        'lab_ajo_campaign_attachment_apply', 'lab_ajo_campaign_attachment_status',
        'lab_profile_seed_schedule_skip_preview', 'lab_profile_seed_schedule_skip_apply',
        'lab_ajo_loyalty_config', 'lab_ajo_loyalty_challenge_list', 'lab_ajo_loyalty_challenge_get',
        'lab_ajo_loyalty_profile_state', 'lab_ajo_loyalty_profile_challenges',
      ]],
      ['aep-lab-ajo-oc-datasets', registerFocusedAjoOcDatasetTools, [
        'lab_ajo_oc_dataset_status', 'lab_ajo_oc_dataset_validate', 'lab_ajo_oc_dataset_job_status',
      ]],
    ]) {
      await requestContext.run({ authSource, principalUid: 'test-principal' }, async () => {
        const server = new McpServer({ name: 'registration-test', version: '1.0.0' });
        installToolAnnotations(server);
        installUsageTelemetry(server, { toolset: id }, { enabled: () => false });
        register(server);
        const client = new Client({ name: 'registration-test-client', version: '1.0.0' });
        const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
        try {
          await server.connect(serverTransport);
          await client.connect(clientTransport);
          const { tools } = await client.listTools();
          if (id === 'aep-lab-profiles' || id === 'aep-lab-general') {
            const preflight = tools.find((tool) => tool.name === 'lab_preflight_profile_generate');
            assert.equal(preflight.inputSchema.properties.refresh.type, 'boolean');
            assert.equal(preflight.inputSchema.required?.includes('refresh') ?? false, false);
          }
          const names = tools.map((tool) => tool.name);
          assert.equal(names.length, contexts.find((context) => context.id === id).toolCount, id);
          assert.equal(new Set(names).size, names.length, `${id} has no duplicate tools`);
          for (const name of required) assert.ok(names.includes(name), `${id}/${authSource}: ${name}`);
        } finally {
          await client.close();
          await server.close();
        }
      });
    }
  }
});

test('full generation preferences registration remains backward compatible', () => {
  const { names, server } = registrationRecorder();
  registerGenerationPrefsTools(server);
  assert.deepEqual(names, [
    'lab_get_generation_prefs',
    'lab_set_generation_prefs',
    'lab_confirm_generation_plan',
    'lab_confirm_profile_generation',
  ]);
});

test('focused profile registration can expose only the confirmation gate', () => {
  const { names, server } = registrationRecorder();
  registerConfirmProfileGenerationTool(server);
  assert.deepEqual(names, ['lab_confirm_profile_generation']);
});

test('focused profile endpoint exposes the complete governed profile lifecycle', () => {
  const { names, server } = registrationRecorder();
  registerFocusedProfileTools(server);
  assert.deepEqual(names, [
    'lab_mcp_access_info',
    'lab_list_industries',
    'lab_profile_infra_status',
    'lab_preflight_profile_generate',
    'lab_confirm_profile_generation',
    'lab_generate_profile',
    'lab_generate_profiles_batch',
    'lab_batch_job_status',
    'lab_lookup_profile',
    'lab_get_profile',
    'lab_update_profile',
    'lab_profile_activity',
    'lab_list_event_targets',
    'lab_preflight_profile_event',
    'lab_send_profile_event',
    'lab_send_profile_events_batch',
    'lab_send_retail_journey_events',
    'lab_snowflake_config',
    'lab_snowflake_test_connection',
    'lab_snowflake_get_profile_by_email',
    'lab_snowflake_enrich_profiles',
    'lab_snowflake_get_profile_bundle',
    'lab_run_playbook',
  ]);
});

test('loading profile and decisioning in either order registers shared batch polling once', async () => {
  for (const categories of [['profile', 'decisioning'], ['decisioning', 'profile']]) {
    const tools = new Map();
    const server = {
      registerTool(name, config, callback) {
        assert.equal(tools.has(name), false, `duplicate ${name}`);
        tools.set(name, { config, callback });
      },
      sendToolListChanged() {},
    };
    registerFocusedMcpGuideTools(server);
    const sessionId = `test-load-${categories.join('-')}`;
    registerSession(sessionId, { server, loadedCategories: new Set(), endpoint: '/mcp/entry' });
    try {
      await requestContext.run({ sessionId, keyId: 'offline-test' }, async () => {
        for (const category of categories) {
          const result = await tools.get('lab_load_toolset').callback({ category });
          assert.equal(JSON.parse(result.content[0].text).ok, true);
        }
      });
      assert.ok(tools.has('lab_generate_profiles_batch'));
      assert.ok(tools.has('lab_batch_job_status'));
    } finally {
      deleteSession(sessionId);
    }
  }
});

test('focused demo-prep endpoint contains governed setup, scrape, stable assets, RTDB and orchestration only', () => {
  const focused = registrationRecorder();
  registerFocusedDemoPrepTools(focused.server);
  assert.equal(focused.names.length, 45);
  assert.deepEqual(focused.names.slice(1, 8), [
    'lab_demo_recipe_list', 'lab_demo_instance_get', 'lab_demo_instance_save',
    'lab_demo_readiness', 'lab_demo_setup_preview', 'lab_demo_setup_apply', 'lab_demo_setup_status',
  ]);
  for (const name of ['lab_image_library_list', 'lab_image_backup_create', 'lab_image_backup_list',
    'lab_image_backup_status', 'lab_image_backup_browse', 'lab_image_folder_create',
    'lab_image_publish_batch_preview', 'lab_image_publish_batch_apply']) assert.ok(focused.names.includes(name));
  assert.deepEqual(focused.names.slice(-11), [
    'lab_brand_scrape_classify_images',
    'lab_demo_customer_switch',
    'lab_demo_assets_inspect',
    'lab_demo_assets_preview_from_scrape',
    'lab_demo_assets_apply',
    'lab_demo_assets_restore',
    'lab_demo_config_inspect',
    'lab_demo_config_preview',
    'lab_demo_config_apply',
    'lab_demo_config_restore',
    'lab_prepare_demo_from_brand_scrape',
  ]);
  assert.equal(focused.names.includes('lab_brand_scrape'), true);
  assert.equal(focused.names.includes('lab_generate_profile'), false);

  const full = registrationRecorder();
  registerProfileTools(full.server);
  assert.equal(full.names.length, 282);
  assert.equal(full.names.some((name) => name.startsWith('lab_command_centre_')), false);
  assert.equal(full.names.includes('lab_profile_seed_schedule_diagnose'), true);
  assert.equal(full.names.includes('lab_profile_seed_schedule_skip_preview'), true);
  assert.equal(full.names.includes('lab_profile_seed_schedule_skip_apply'), true);
  assert.equal(focused.names.includes('lab_profile_seed_schedule_skip_preview'), false);
  assert.equal(focused.names.includes('lab_profile_seed_schedule_skip_apply'), false);
  for (const tool of focused.names) assert.equal(full.names.includes(tool), true, `${tool} should remain in the full MCP`);
});

test('entry loader adds platform cleanup once without broadening other focused endpoints', async () => {
  const tools = new Map();
  const server = {
    registerTool(name, config, callback) {
      assert.equal(tools.has(name), false);
      tools.set(name, { config, callback });
    },
    sendToolListChanged() {},
  };
  registerFocusedMcpGuideTools(server);
  const sessionId = 'test-platform-cleanup-loader';
  registerSession(sessionId, { server, loadedCategories: new Set(), endpoint: '/mcp/entry' });
  try {
    await requestContext.run({ sessionId, keyId: 'offline-test' }, async () => {
      const load = tools.get('lab_load_toolset').callback;
      const result = await load({ category: 'platform-cleanup' });
      assert.equal(JSON.parse(result.content[0].text).ok, true);
      const again = await load({ category: 'platform-cleanup' });
      assert.equal(JSON.parse(again.content[0].text).alreadyLoaded, true);
    });
    assert.equal(tools.size, 14);
    assert.ok(tools.has('lab_platform_asset_delete'));
    const focused = registrationRecorder();
    registerFocusedAjoCleanupTools(focused.server);
    assert.equal(focused.names.includes('lab_platform_asset_delete'), false);
  } finally {
    deleteSession(sessionId);
  }
});

test('focused PDF endpoint contains access plus the complete PDF preparation lifecycle', () => {
  const focused = registrationRecorder();
  registerFocusedPdfTools(focused.server);
  assert.equal(focused.names.length, 14);
  assert.deepEqual(focused.names, [
    'lab_mcp_access_info',
    'lab_pdf_capabilities', 'lab_pdf_draft_list', 'lab_pdf_draft_get', 'lab_pdf_draft_save',
    'lab_pdf_extract_docx_data', 'lab_pdf_html_preview', 'lab_pdf_generate',
    'lab_pdf_job_list', 'lab_pdf_job_status', 'lab_pdf_server_template_list',
    'lab_pdf_server_template_analyse', 'lab_pdf_server_template_publish', 'lab_pdf_server_template_archive',
  ]);
  const full = registrationRecorder();
  registerProfileTools(full.server);
  for (const tool of focused.names.slice(1)) assert.equal(full.names.includes(tool), true, `${tool} should remain in the full MCP`);
});

test('focused entry endpoint is access plus advisory tools and lab_load_toolset', () => {
  const { names, server } = registrationRecorder();
  registerFocusedMcpGuideTools(server);
  assert.deepEqual(names, [
    'lab_mcp_access_info',
    'lab_mcp_contexts',
    'lab_mcp_recommend_context',
    'lab_mcp_workflow',
    'lab_load_toolset',
  ]);
});

test('focused AJO cleanup endpoint contains access plus six governed tools', () => {
  const focused = registrationRecorder();
  registerFocusedAjoCleanupTools(focused.server);
  assert.deepEqual(focused.names, [
    'lab_mcp_access_info',
    'lab_ajo_journey_list', 'lab_ajo_journey_audit', 'lab_ajo_journey_delete',
    'lab_ajo_campaign_list', 'lab_ajo_campaign_audit', 'lab_ajo_campaign_delete',
  ]);
});

test('focused weather endpoint is access plus current, forecast, and map lookups', () => {
  const { names, server } = registrationRecorder();
  registerFocusedWeatherTools(server);
  assert.deepEqual(names, ['lab_mcp_access_info', 'lab_weather_current', 'lab_weather_forecast', 'lab_weather_map']);
});

test('focused geo-insights endpoint exposes only access, weather, hotspot, and seed tools', () => {
  const focused = registrationRecorder();
  registerFocusedGeoInsightsTools(focused.server);
  assert.deepEqual(focused.names, [
    'lab_mcp_access_info',
    'lab_weather_current',
    'lab_audience_geo_hotspots',
    'lab_seed_geo_demo',
  ]);

  const full = registrationRecorder();
  registerProfileTools(full.server);
  for (const name of focused.names) assert.equal(full.names.includes(name), true, `${name} should remain in the full MCP`);
});

test('focused Firefly endpoint exposes access plus governed image, video, and audio operations', () => {
  const { names, server } = registrationRecorder();
  registerFocusedFireflyTools(server);
  assert.deepEqual(names, [
    'lab_mcp_access_info',
    'lab_firefly_capabilities', 'lab_firefly_generate_preview', 'lab_firefly_generate_apply',
    'lab_firefly_generate_video_preview', 'lab_firefly_generate_video_apply',
    'lab_firefly_audio_voice_list',
    'lab_firefly_audio_speech_preview', 'lab_firefly_audio_speech_apply',
    'lab_firefly_audio_transcribe_preview', 'lab_firefly_audio_transcribe_apply',
    'lab_firefly_audio_dub_preview', 'lab_firefly_audio_dub_apply',
    'lab_firefly_job_status', 'lab_firefly_job_get', 'lab_firefly_publish_preview', 'lab_firefly_job_cancel',
  ]);
});

test('focused creativity endpoint exposes governed production APIs without duplicating Firefly', () => {
  const { names, server } = registrationRecorder();
  registerFocusedCreativityTools(server);
  assert.deepEqual(names, [
    'lab_mcp_access_info', 'lab_creativity_capabilities', 'lab_creativity_access_probe',
    'lab_creativity_photoshop_edit_preview', 'lab_creativity_photoshop_edit_apply',
    'lab_creativity_indesign_merge_preview', 'lab_creativity_indesign_merge_apply',
    'lab_creativity_substance_render_preview', 'lab_creativity_substance_render_apply',
    'lab_creativity_express_documents', 'lab_creativity_express_document_get',
    'lab_creativity_express_variation_preview', 'lab_creativity_express_variation_apply',
    'lab_creativity_illustrator_trace_preview', 'lab_creativity_illustrator_trace_apply',
    'lab_creativity_job_status',
  ]);
  assert.equal(names.some((name) => name.startsWith('lab_firefly_')), false);
});

test('focused Adobe capabilities endpoint is read-only inventory plus bounded probes', () => {
  const { names, server } = registrationRecorder();
  registerFocusedAdobeCapabilityTools(server);
  assert.deepEqual(names, [
    'lab_mcp_access_info', 'adobe_api_catalog', 'ajo_suppression_addresses', 'genstudio_experience_list',
  ]);
});

test('focused measurement quality endpoint contains access plus five read-only diagnostics', () => {
  const { names, server } = registrationRecorder();
  registerFocusedMeasurementQualityTools(server);
  assert.deepEqual(names, [
    'lab_mcp_access_info', 'assurance_session_list', 'assurance_event_inspect',
    'launch_property_audit', 'launch_environment_list', 'status_incident_correlate',
  ]);
});

test('focused Commerce Optimizer endpoint is access plus fourteen governed tools', () => {
  const { names, server } = registrationRecorder();
  registerFocusedCommerceOptimizerTools(server);
  assert.deepEqual(names, [
    'lab_mcp_access_info',
    'commerce_optimizer_access_info', 'commerce_optimizer_capabilities', 'commerce_optimizer_view_check',
    'commerce_optimizer_attribute_metadata', 'commerce_optimizer_product_search', 'commerce_optimizer_product_get',
    'commerce_optimizer_category_tree', 'commerce_optimizer_navigation', 'commerce_optimizer_recommendations',
    'commerce_optimizer_graphql_query', 'commerce_optimizer_ingestion_change_preview',
    'commerce_optimizer_ingestion_change_apply', 'commerce_optimizer_ingestion_delete_audit',
    'commerce_optimizer_ingestion_delete_apply',
  ]);
});

test('focused Commerce endpoint exposes access plus eighteen storefront-prep tools', () => {
  const focused = registrationRecorder();
  registerFocusedCommerceTools(focused.server);
  assert.deepEqual(focused.names, [
    'lab_mcp_access_info',
    'commerce_access_info', 'commerce_capabilities', 'commerce_store_configs', 'commerce_catalog_summary',
    'commerce_product_search', 'commerce_product_get', 'commerce_category_tree', 'commerce_inventory_status',
    'commerce_product_attributes', 'commerce_inventory_sources', 'commerce_product_media', 'commerce_category_products',
    'commerce_graphql_schema', 'commerce_graphql_query', 'commerce_admin_change_preview', 'commerce_admin_change_apply',
    'commerce_admin_delete_audit', 'commerce_admin_delete_apply',
  ]);
});

test('figma endpoint exposes only access info and the Figma toolset', () => {
  const { names, server } = registrationRecorder();
  registerFocusedFigmaTools(server);
  assert.deepEqual(names, [
    'lab_mcp_access_info', 'figma_whoami', 'figma_parse_url', 'figma_get_file', 'figma_get_metadata',
    'figma_get_design_context', 'figma_get_screenshot', 'figma_get_image_fills', 'figma_get_components',
    'figma_get_styles', 'figma_get_variables', 'figma_get_comments', 'figma_preview_comment',
    'figma_post_comment', 'figma_list_team_projects', 'figma_list_project_files',
  ]);
});
