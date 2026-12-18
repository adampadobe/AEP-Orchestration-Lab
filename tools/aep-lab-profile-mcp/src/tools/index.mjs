import { registerListIndustriesTool } from './listIndustries.mjs';
import { registerListSandboxesTool } from './listSandboxes.mjs';
import { registerProfileInfraStatusTool } from './profileInfraStatus.mjs';
import { registerGenerateProfileTool } from './generateProfile.mjs';
import { registerLookupProfileTool } from './lookupProfile.mjs';
import { registerGetProfileTool } from './getProfile.mjs';
import { registerUpdateProfileTool } from './updateProfile.mjs';
import { registerProfileActivityTool } from './profileActivity.mjs';
import { registerGenerateProfilesBatchTool } from './generateProfilesBatch.mjs';
import { registerBatchJobStatusTool } from './batchJobStatus.mjs';
import { registerRunPlaybookTool } from './runPlaybook.mjs';
import { registerProvisionProfileInfraStepTool } from './provisionProfileInfraStep.mjs';
import { registerEnableProfileTool } from './enableProfile.mjs';
import { registerSandboxProfileConfigTool } from './sandboxProfileConfig.mjs';
import { registerOnboardSandboxTool } from './onboardSandbox.mjs';
import { registerMcpAccessInfoTool } from './mcpAccessInfo.mjs';
import { registerListEventTargetsTool } from './listEventTargets.mjs';
import { registerSendProfileEventTool } from './sendProfileEvent.mjs';
import { registerSendEdgeEventTool } from './sendEdgeEvent.mjs';
import { registerPreflightProfileEventTool } from './preflightProfileEvent.mjs';
import { registerGetExecutionFrameworkTool } from './getExecutionFramework.mjs';
import { registerGetIndustryPlaybookTool } from './getIndustryPlaybook.mjs';
import { registerPreflightProfileGenerateTool } from './preflightProfileGenerate.mjs';
import { registerConfirmProfileGenerationTool, registerGenerationPrefsTools } from './generationPrefs.mjs';
import { registerListRecentProfilesTool } from './listRecentProfiles.mjs';
import { registerBrandScrapeTools } from './brandScrape.mjs';
import { registerGenerateProfileFromBrandScrapeTools } from './generateProfileFromBrandScrape.mjs';
import { registerPrepareDemoFromBrandScrapeTool } from './prepareDemoFromBrandScrape.mjs';
import { registerCreateJourneyFromBrandScrapeTool } from './createJourneyFromBrandScrape.mjs';
import { registerSendRetailJourneyEventsTool } from './sendRetailJourneyEvents.mjs';
import { registerSendProfileEventsBatchTool } from './sendProfileEventsBatch.mjs';
import { registerMcpFirstRunSetupTool } from './mcpFirstRunSetup.mjs';
import { registerSetupEventInfraTool } from './setupEventInfra.mjs';
import { registerEnableEventProfileTool } from './enableEventProfile.mjs';
import { registerEventConfigTools } from './eventConfig.mjs';
import { registerDecisioningTools } from './decisioningTools.mjs';
import { registerSnowflakeTools } from './snowflakeTools.mjs';
import { registerSnowflakeWorkspaceTools } from './snowflakeWorkspace.mjs';
import { registerLiveActivityTools } from './liveActivityTools.mjs';
import { registerDemoConfigTools } from './demoConfig.mjs';
import { registerAudienceTools } from './audienceTools.mjs';
import { registerPlatformCleanupTools } from './platformCleanupTools.mjs';
import { registerDemoAssetTools } from './demoAssets.mjs';
import { registerAjoCleanupTools } from './ajoCleanupTools.mjs';
import { registerMcpGuideTools } from './mcpGuideTools.mjs';
import { registerPdfTools } from './pdfTools.mjs';
import { registerLoadToolsetTool } from './loadToolset.mjs';
import { registerWeatherTools } from './weatherTools.mjs';
import { registerFigmaTools } from './figmaTools.mjs';
import { registerCommerceTools } from './commerceTools.mjs';
import { registerCommerceOptimizerTools } from './commerceOptimizerTools.mjs';
import { registerFireflyTools } from './fireflyTools.mjs';
import { registerCreativityTools } from './creativityTools.mjs';
import { registerAdobeCapabilityTools } from './adobeCapabilityTools.mjs';
import { registerMeasurementQualityTools } from './measurementQualityTools.mjs';
import { registerGeoInsightsTools } from './geoInsightsTools.mjs';
import { registerAjoOcDatasetTools } from './ajoOcDatasetTools.mjs';
import { registerAjoChannelConfigTools } from './ajoChannelConfigTools.mjs';
import { registerAjoCampaignDraftTools } from './ajoCampaignDraftTools.mjs';
import { registerAjoCampaignAttachmentTools } from './ajoCampaignAttachmentTools.mjs';
import { registerAjoLoyaltyTools } from './ajoLoyaltyTools.mjs';
import { registerAepIngestionDiagnosticsTools } from './aepIngestionDiagnosticsTools.mjs';
import { registerDemoSetupTools } from './demoSetupTools.mjs';

const batchStatusServers = new WeakSet();
function registerSharedBatchJobStatusTool(mcpServer) {
  if (batchStatusServers.has(mcpServer)) return;
  registerBatchJobStatusTool(mcpServer);
  batchStatusServers.add(mcpServer);
}

/**
 * Register all Profile MCP tools on the MCP server.
 * @param {import('@modelcontextprotocol/sdk/server/mcp.js').McpServer} mcpServer
 */
export function registerProfileTools(mcpServer) {
  registerMcpGuideTools(mcpServer);
  registerPdfTools(mcpServer);
  registerGetExecutionFrameworkTool(mcpServer);
  registerGetIndustryPlaybookTool(mcpServer);
  registerPreflightProfileGenerateTool(mcpServer);
  registerGenerationPrefsTools(mcpServer);
  registerListRecentProfilesTool(mcpServer);
  registerListIndustriesTool(mcpServer);
  registerListSandboxesTool(mcpServer);
  registerMcpAccessInfoTool(mcpServer);
  registerMcpFirstRunSetupTool(mcpServer);
  registerDemoConfigTools(mcpServer);
  registerDemoSetupTools(mcpServer);
  registerDemoAssetTools(mcpServer);
  registerProfileInfraStatusTool(mcpServer);
  registerGenerateProfileTool(mcpServer);
  registerLookupProfileTool(mcpServer);
  registerGetProfileTool(mcpServer);
  registerUpdateProfileTool(mcpServer);
  registerProfileActivityTool(mcpServer);
  registerListEventTargetsTool(mcpServer);
  registerSetupEventInfraTool(mcpServer);
  registerEnableEventProfileTool(mcpServer);
  registerEventConfigTools(mcpServer);
  registerDecisioningTools(mcpServer);
  registerAjoLoyaltyTools(mcpServer);
  registerAudienceTools(mcpServer);
  registerPlatformCleanupTools(mcpServer);
  registerAjoCleanupTools(mcpServer);
  registerAjoOcDatasetTools(mcpServer);
  registerAjoChannelConfigTools(mcpServer);
  registerAjoCampaignDraftTools(mcpServer);
  registerAjoCampaignAttachmentTools(mcpServer);
  registerAepIngestionDiagnosticsTools(mcpServer);
  registerSnowflakeTools(mcpServer);
  registerSnowflakeWorkspaceTools(mcpServer);
  registerLiveActivityTools(mcpServer);
  registerSendProfileEventTool(mcpServer);
  registerSendEdgeEventTool(mcpServer);
  registerPreflightProfileEventTool(mcpServer);
  registerSendRetailJourneyEventsTool(mcpServer);
  registerSendProfileEventsBatchTool(mcpServer);
  registerGenerateProfilesBatchTool(mcpServer);
  registerSharedBatchJobStatusTool(mcpServer);
  registerRunPlaybookTool(mcpServer);
  registerProvisionProfileInfraStepTool(mcpServer);
  registerEnableProfileTool(mcpServer);
  registerSandboxProfileConfigTool(mcpServer);
  registerOnboardSandboxTool(mcpServer);
  registerBrandScrapeTools(mcpServer);
  registerGenerateProfileFromBrandScrapeTools(mcpServer);
  registerPrepareDemoFromBrandScrapeTool(mcpServer);
  registerCreateJourneyFromBrandScrapeTool(mcpServer);
  registerWeatherTools(mcpServer);
  registerCommerceTools(mcpServer);
  registerCommerceOptimizerTools(mcpServer);
  registerFireflyTools(mcpServer);
  registerCreativityTools(mcpServer);
  registerAdobeCapabilityTools(mcpServer);
  registerMeasurementQualityTools(mcpServer);
  registerGeoInsightsTools(mcpServer);
}

/**
 * Domain-only composers (no lab_mcp_access_info) — shared between the
 * `registerFocused*` endpoint composites below and the `lab_load_toolset`
 * category map, so a tool already present in a session (like the access-info
 * tool every focused endpoint starts with) never gets registered twice.
 */
function registerProfileDomainTools(mcpServer) {
  registerListIndustriesTool(mcpServer);
  registerProfileInfraStatusTool(mcpServer);
  registerPreflightProfileGenerateTool(mcpServer);
  registerConfirmProfileGenerationTool(mcpServer);
  registerGenerateProfileTool(mcpServer);
  registerGenerateProfilesBatchTool(mcpServer);
  registerSharedBatchJobStatusTool(mcpServer);
  registerLookupProfileTool(mcpServer);
  registerGetProfileTool(mcpServer);
  registerUpdateProfileTool(mcpServer);
  registerProfileActivityTool(mcpServer);
  registerListEventTargetsTool(mcpServer);
  registerPreflightProfileEventTool(mcpServer);
  registerSendProfileEventTool(mcpServer);
  registerSendProfileEventsBatchTool(mcpServer);
  registerSendRetailJourneyEventsTool(mcpServer);
  registerSnowflakeTools(mcpServer, {
    include: new Set([
      'lab_snowflake_config',
      'lab_snowflake_test_connection',
      'lab_snowflake_get_profile_by_email',
      'lab_snowflake_enrich_profiles',
      'lab_snowflake_get_profile_bundle',
    ]),
  });
  registerRunPlaybookTool(mcpServer);
}

function registerDemoPrepDomainTools(mcpServer) {
  registerDemoSetupTools(mcpServer);
  registerBrandScrapeTools(mcpServer);
  registerDemoAssetTools(mcpServer);
  registerDemoConfigTools(mcpServer);
  registerPrepareDemoFromBrandScrapeTool(mcpServer);
}

function registerDecisioningDomainTools(mcpServer) {
  registerDecisioningTools(mcpServer);
  registerAjoLoyaltyTools(mcpServer);
  registerSharedBatchJobStatusTool(mcpServer);
}

function registerCommerceDomainTools(mcpServer) {
  registerCommerceTools(mcpServer);
}

function registerCommerceOptimizerDomainTools(mcpServer) {
  registerCommerceOptimizerTools(mcpServer);
}

function registerFireflyDomainTools(mcpServer) {
  registerFireflyTools(mcpServer);
}

function registerCreativityDomainTools(mcpServer) {
  registerCreativityTools(mcpServer);
}

function registerAdobeCapabilityDomainTools(mcpServer) {
  registerAdobeCapabilityTools(mcpServer);
}

function registerMeasurementQualityDomainTools(mcpServer) {
  registerMeasurementQualityTools(mcpServer);
}

function registerFigmaDomainTools(mcpServer) {
  registerFigmaTools(mcpServer);
}

/** Categories `lab_load_toolset` can pull into an already-open session. */
const LOADABLE_TOOLSETS = {
  snowflake: registerSnowflakeWorkspaceTools,
  profile: registerProfileDomainTools,
  audiences: registerAudienceTools,
  'ajo-cleanup': registerAjoCleanupTools,
  'platform-cleanup': registerPlatformCleanupTools,
  decisioning: registerDecisioningDomainTools,
  'demo-prep': registerDemoPrepDomainTools,
  pdf: registerPdfTools,
  weather: registerWeatherTools,
  commerce: registerCommerceDomainTools,
  'commerce-optimizer': registerCommerceOptimizerDomainTools,
  firefly: registerFireflyDomainTools,
  creativity: registerCreativityDomainTools,
  'adobe-capabilities': registerAdobeCapabilityDomainTools,
  'measurement-quality': registerMeasurementQualityDomainTools,
  figma: registerFigmaDomainTools,
};

/**
 * Read-only capability directory and cross-context planning, plus access
 * check and lab_load_toolset — this is the one endpoint meant to start
 * small and grow, so it's the only place lab_load_toolset is exposed (the
 * full `/mcp` catalog already has every category loaded; the other focused
 * endpoints are intentionally scoped and shouldn't be able to widen
 * themselves).
 */
export function registerFocusedMcpGuideTools(mcpServer) {
  registerMcpAccessInfoTool(mcpServer);
  registerMcpGuideTools(mcpServer);
  registerLoadToolsetTool(mcpServer, LOADABLE_TOOLSETS);
}

/** Small, high-frequency catalog for clients that eagerly load only a few tools. */
export function registerFocusedProfileTools(mcpServer) {
  registerMcpAccessInfoTool(mcpServer);
  registerProfileDomainTools(mcpServer);
}

export function registerFocusedSnowflakeTools(mcpServer) {
  registerMcpAccessInfoTool(mcpServer);
  registerSnowflakeTools(mcpServer, {
    include: new Set(['lab_snowflake_config', 'lab_snowflake_test_connection']),
  });
  registerSnowflakeWorkspaceTools(mcpServer);
}

/** Governed audience cleanup catalog: access check, list, audit, one delete. */
export function registerFocusedAudienceTools(mcpServer) {
  registerMcpAccessInfoTool(mcpServer);
  registerAudienceTools(mcpServer);
}

/** Governed AJO cleanup catalog: access check, read-only audit, and one exact delete. */
export function registerFocusedAjoCleanupTools(mcpServer) {
  registerMcpAccessInfoTool(mcpServer);
  registerAjoCleanupTools(mcpServer);
}

/** Read-only Orchestrated Campaign dataset inventory, validation, and job status. */
export function registerFocusedAjoOcDatasetTools(mcpServer) {
  registerMcpAccessInfoTool(mcpServer);
  registerAjoOcDatasetTools(mcpServer, { readOnlyOnly: true });
}

/** Decisioning evaluation and catalog tools, plus the access check. */
export function registerFocusedDecisioningTools(mcpServer) {
  registerMcpAccessInfoTool(mcpServer);
  registerDecisioningDomainTools(mcpServer);
}

/** Focused customer demo preparation: scrape, stable assets, and governed RTDB. */
export function registerFocusedDemoPrepTools(mcpServer) {
  registerMcpAccessInfoTool(mcpServer);
  registerDemoPrepDomainTools(mcpServer);
}

/** Focused PDF preparation, stored output, and server-template catalog. */
export function registerFocusedPdfTools(mcpServer) {
  registerMcpAccessInfoTool(mcpServer);
  registerPdfTools(mcpServer);
}

/** Focused weather lookups from OpenWeatherMap: current conditions and 5-day/3-hour forecast. */
export function registerFocusedWeatherTools(mcpServer) {
  registerMcpAccessInfoTool(mcpServer);
  registerWeatherTools(mcpServer);
}

/** Shared live-weather context and governed audience geo-hotspots. */
export function registerFocusedGeoInsightsTools(mcpServer) {
  registerMcpAccessInfoTool(mcpServer);
  registerWeatherTools(mcpServer, { currentOnly: true });
  registerGeoInsightsTools(mcpServer);
}

/** Focused, governed Adobe Commerce as a Cloud Service demo preparation. */
export function registerFocusedCommerceTools(mcpServer) {
  registerMcpAccessInfoTool(mcpServer);
  registerCommerceDomainTools(mcpServer);
}

/** Focused, governed Adobe Commerce Optimizer demo preparation. */
export function registerFocusedCommerceOptimizerTools(mcpServer) {
  registerMcpAccessInfoTool(mcpServer);
  registerCommerceOptimizerDomainTools(mcpServer);
}

/** Focused, governed Adobe Firefly Image 5 generation. */
export function registerFocusedFireflyTools(mcpServer) {
  registerMcpAccessInfoTool(mcpServer);
  registerFireflyDomainTools(mcpServer);
}

export function registerFocusedCreativityTools(mcpServer) {
  registerMcpAccessInfoTool(mcpServer);
  registerCreativityDomainTools(mcpServer);
}

/** Read-only Adobe Developer Console capability catalog plus bounded AJO and GenStudio probes. */
export function registerFocusedAdobeCapabilityTools(mcpServer) {
  registerMcpAccessInfoTool(mcpServer);
  registerAdobeCapabilityDomainTools(mcpServer);
}

/** Read-only Assurance, Tags audit, and Adobe Status correlation. */
export function registerFocusedMeasurementQualityTools(mcpServer) {
  registerMcpAccessInfoTool(mcpServer);
  registerMeasurementQualityDomainTools(mcpServer);
}

/** Figma REST API (server-held token): file structure, design context, renders, components, styles, variables, comments. */
export function registerFocusedFigmaTools(mcpServer) {
  registerMcpAccessInfoTool(mcpServer);
  registerFigmaDomainTools(mcpServer);
}
