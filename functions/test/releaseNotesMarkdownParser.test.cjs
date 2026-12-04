'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSourceProducts, parseMarkdownTableRows, inferBadge, monthInfo } = require('../releaseNotesMarkdownParser');

const table = (title, body = 'Example capability.') =>
  `<table><thead><tr><th><strong>${title}</strong></th></tr></thead><tbody><tr><td><p>${body}</p></td></tr></tbody></table>`;

test('table parsing drops headers, preserves empty cells, and cleans Markdown without inventing GA', () => {
  const rows = parseMarkdownTableRows(`
| Feature | Description |
| --- | --- |
| [!BADGE Beta]{type=Informative} Test feature | Use **Mapping** with \`email\`. |
| Source | Description |
| Empty description | | November 2 |
`);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].title, 'Test feature');
  assert.equal(rows[0].body, 'Use Mapping with email.');
  assert.equal(rows[0].badge, 'Beta');
  assert.equal(rows[1].body, '');
  assert.equal(inferBadge('Available with planned environment upgrades'), 'Update');
});

test('AEP and CDP retain their source period and separate platform from activation features', () => {
  const [aep, cdp] = parseSourceProducts('aep', `
title: Adobe Experience Platform Release Notes October 2026
**Release date: October 27, 2026**
## Destinations {#destinations}
| Feature | Description |
| --- | --- |
| Activation | Export audiences. |
## Real-Time Customer Profile {#profile}
| Feature | Description |
| --- | --- |
| Profile feature | A profile update. |
## Sources {#sources}
| Source | Description |
| --- | --- |
| Ingestion feature | Connect a source. |
`);
  assert.equal(aep.releases[0].periodId, '2026-10');
  assert.equal(aep.releases[0].releaseDate, '2026-10-27');
  assert.deepEqual(aep.highlights.map((item) => item.title), ['Ingestion feature']);
  assert.deepEqual(cdp.highlights.map((item) => item.title), ['Activation', 'Profile feature']);
});

test('AJO understands December updates, abbreviated anchors, capability grouping and upcoming accordions', () => {
  const products = parseSourceProducts('ajo', `
## December '26 updates {#dec-26-release-notes}
### Integrations {#dec-26-integrations}
* **Wallet integration** - Send a wallet update.

  Availability date: December 2, 2026
## November '26 release notes {#nov-26-release-notes}
### Journeys {#nov-26-journeys}
${table('Journey alerts', 'Investigate an alert.')}
### Campaigns {#nov-26-orchestrated-campaigns}
${table('Campaign skill', 'Inspect a campaign.')}
+++ Coming soon — Information below is subject to change.
* **More message actions** - Build larger campaigns.
+++
### Decisioning {#nov-26-decisioning}
* **Ranking feature** - Rank items.
`);
  const byId = Object.fromEntries(products.map((product) => [product.id, product]));
  assert.equal(byId.ajo.releases[0].periodId, '2026-12');
  assert.equal(byId.ajo.highlights[0].availableOn, '2026-12-02');
  assert.equal(byId.ajoJ.releases[0].periodId, '2026-11');
  assert.equal(byId.ajoC.highlights[0].title, 'Campaign skill');
  assert.equal(byId.ajoC.highlights[1].badge, 'Soon');
  assert.equal(byId.ajoDecisioning.highlights[0].title, 'Ranking feature');
  assert.deepEqual(byId.ajo.highlights.map((item) => item.title), ['Wallet integration']);
});

test('Target tables retain exact dates; AEM and GenStudio use their independent release periods', () => {
  const [target] = parseSourceProducts('target', `
## [!DNL Target Standard/Premium] 26.12.1 (December 10, 2026)
${table('Upcoming menu')}
## [!DNL Target Standard/Premium] 26.11.1 (November 12, 2026)
${table('Existing menu')}
| Area | Change | Issue |
| --- | --- | --- |
| Activities | Fixed incorrect goal settings. | TGT-123 |
`);
  assert.equal(target.releases[0].releaseDate, '2026-12-10');
  assert.equal(target.releases[1].releaseDate, '2026-11-12');
  assert.deepEqual(target.releases[1].sections[0].items.map((item) => item.title), ['Activities', 'Existing menu']);
  const [aem] = parseSourceProducts('aem', `
The current feature release (2026.11.0) is November 19, 2026. The next is planned for December 10, 2026.
## Release Overview {#overview}
* **Authoring:** Refine existing content.
`);
  assert.equal(aem.releases[0].releaseDate, '2026-11-19');
  assert.equal(aem.highlights[0].title, 'Authoring');
  const [genstudio] = parseSourceProducts('genstudio', `
## 2026.10.15 {#latest}
### Conversation editing
Refine the previous generation.
## Earlier release notes
### Unrelated old feature
Old description.
`);
  assert.equal(genstudio.releases[0].periodId, '2026-10');
  assert.deepEqual(genstudio.highlights.map((item) => item.title), ['Conversation editing']);
});

test('Brand Visibility parses dated HTML blocks without duplicating nested bullets', () => {
  const [product] = parseSourceProducts('brandVisibility', `
<html><body>
<div class="release-notes"><div><div>Date</div><div>2026-12-02</div></div>
<div><div>Features</div><div><ul><li><strong>Prompt limits</strong><ul><li>View capacity.</li></ul></li></ul></div></div></div>
<div class="release-notes"><div><div>Date</div><div>2026-12-01</div></div>
<div><div>Features</div><div><ul><li><strong>Dashboards</strong><ul><li>Inspect performance.</li></ul></li></ul></div></div></div>
</body></html>`);
  assert.equal(product.releases.length, 2);
  assert.deepEqual(product.releases.flatMap((entry) => entry.sections.flatMap((section) =>
    section.items.map((item) => item.title))), ['Prompt limits', 'Dashboards']);
});

test('invalid periods and changed source structures fail instead of becoming successful zero counts', () => {
  assert.equal(monthInfo('Unknown'), null);
  assert.equal(monthInfo('December 40, 2026'), null);
  assert.equal(monthInfo('2026.13.02'), null);
  assert.throws(() => parseSourceProducts('target', 'A different page layout'), /periods/);
  assert.throws(() => parseSourceProducts('genstudio', '## 2026.10.15\nNo recognizable features.'), /features/);
});
