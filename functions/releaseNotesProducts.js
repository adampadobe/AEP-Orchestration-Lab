'use strict';

const SOURCES = {
  aep: {
    raw: 'https://raw.githubusercontent.com/AdobeDocs/experience-platform.en/main/help/release-notes/latest/latest.md',
    experienceLeague: 'https://experienceleague.adobe.com/en/docs/experience-platform/release-notes/latest',
  },
  ajo: {
    raw: 'https://raw.githubusercontent.com/AdobeDocs/journey-optimizer.en/main/help/using/rn/release-notes.md',
    experienceLeague: 'https://experienceleague.adobe.com/en/docs/journey-optimizer/using/whats-new/release-notes',
  },
  cja: {
    raw: 'https://raw.githubusercontent.com/AdobeDocs/analytics-platform.en/main/help/release-notes/latest.md',
    experienceLeague: 'https://experienceleague.adobe.com/en/docs/analytics-platform/using/releases/latest',
  },
  campaign: {
    raw: 'https://raw.githubusercontent.com/AdobeDocs/campaign-web.en/main/help/v8/rn/release-notes.md',
    experienceLeague: 'https://experienceleague.adobe.com/en/docs/campaign-web/v8/release-notes/whats-new',
  },
  brandConcierge: {
    raw: 'https://raw.githubusercontent.com/AdobeDocs/brand-concierge.en/main/help/release-notes/current.md',
    experienceLeague: 'https://experienceleague.adobe.com/en/docs/brand-concierge/content/release-notes/current',
  },
  brandVisibility: {
    raw: 'https://abv.adobe.com/articles/release-notes',
    experienceLeague: 'https://abv.adobe.com/articles/release-notes',
  },
  target: {
    raw: 'https://raw.githubusercontent.com/AdobeDocs/target.en/main/help/main/r-release-notes/release-notes.md',
    experienceLeague: 'https://experienceleague.adobe.com/en/docs/target/using/release-notes/release-notes',
  },
  aem: {
    raw: 'https://raw.githubusercontent.com/AdobeDocs/experience-manager-cloud-service.en/main/help/release-notes/release-notes-cloud/release-notes-current.md',
    experienceLeague: 'https://experienceleague.adobe.com/en/docs/experience-manager-cloud-service/content/release-notes/release-notes/release-notes-current',
  },
  genstudio: {
    raw: 'https://raw.githubusercontent.com/AdobeDocs/genstudio-for-performance-marketing.en/main/help/user-guide/release-notes.md',
    experienceLeague: 'https://experienceleague.adobe.com/en/docs/genstudio-for-performance-marketing/user-guide/release-notes',
  },
};

const PRODUCTS = [
  { id: 'aep', sourceId: 'aep', name: 'Adobe Experience Platform', shortName: 'AEP' },
  { id: 'cdp', sourceId: 'aep', name: 'Adobe Real-Time CDP', shortName: 'Real-Time CDP' },
  { id: 'ajoJ', sourceId: 'ajo', name: 'Adobe Journey Optimizer — Journeys', shortName: 'AJO · Journeys', group: 'AJO' },
  { id: 'ajoC', sourceId: 'ajo', name: 'Adobe Journey Optimizer — Orchestrated Campaigns', shortName: 'AJO · Campaigns', group: 'AJO' },
  { id: 'ajoDecisioning', sourceId: 'ajo', name: 'Adobe Journey Optimizer — Decisioning', shortName: 'AJO · Decisioning', group: 'AJO' },
  { id: 'ajo', sourceId: 'ajo', name: 'Adobe Journey Optimizer — Other updates', shortName: 'AJO · Other', group: 'AJO' },
  { id: 'cja', sourceId: 'cja', name: 'Customer Journey Analytics', shortName: 'CJA' },
  { id: 'campaign', sourceId: 'campaign', name: 'Adobe Campaign v8 Web UI', shortName: 'Campaign Web UI' },
  { id: 'brandConcierge', sourceId: 'brandConcierge', name: 'Adobe Brand Concierge', shortName: 'Brand Concierge' },
  { id: 'brandVisibility', sourceId: 'brandVisibility', name: 'Adobe Brand Visibility', shortName: 'Brand Visibility' },
  { id: 'target', sourceId: 'target', name: 'Adobe Target', shortName: 'Target' },
  { id: 'aem', sourceId: 'aem', name: 'Adobe Experience Manager as a Cloud Service', shortName: 'AEM Cloud Service' },
  { id: 'genstudio', sourceId: 'genstudio', name: 'Adobe GenStudio for Performance Marketing', shortName: 'GenStudio' },
];

module.exports = { SOURCES, PRODUCTS };
