/**
 * Pure navigation contract shared by the browser and catalogue/coverage tools.
 * The legacy NAV literal remains the source of launch URLs and access flags.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AepLabNavData = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var GROUPS = [
    { id: 'profiles', group: 'Profiles & data' },
    { id: 'journeys', group: 'Journeys & events' },
    { id: 'decisioning', group: 'Decisioning' },
    { id: 'demos', group: 'Demos & assets' },
    { id: 'architecture', group: 'Architecture' },
    { id: 'settings', group: 'Settings & connections' },
  ];
  var COLLECTIONS = ['customer-demos', 'reusable-experiences', 'demo-recipes'];
  // Vendored Spectrum 2 artwork; Apache-2.0 attribution: vendor/spectrum-workflow-icons/LICENSE.txt.
  var COLLECTION_ICONS = {
    'customer-demos': '<svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" focusable="false" data-nav-spectrum-icon="S2_Icon_Buildings_20_N.svg"><path d="m16.75,17h-1.75c-.41406,0-.75-.33594-.75-.75s.33594-.75.75-.75h1.75c.41406,0,.75049-.33691.75049-.75v-6.5c0-.41309-.33643-.75-.75049-.75h-1.75c-.41406,0-.75-.33594-.75-.75s.33594-.75.75-.75h1.75c1.24072,0,2.25049,1.00977,2.25049,2.25v6.5c0,1.24023-1.00977,2.25-2.25049,2.25Z"/><circle cx="9" cy="7" r="1"/><circle cx="5" cy="10.00019" r="1"/><circle cx="5" cy="7" r="1"/><path d="m10.75,3H3.25c-1.24072,0-2.25,1.00977-2.25,2.25v9.5c0,1.24023,1.00928,2.25,2.25,2.25h7.5c1.24072,0,2.25-1.00977,2.25-2.25V5.25c0-1.24023-1.00928-2.25-2.25-2.25Zm-2.50146,12.5h-2.49854v-1c0-.41309.33643-.75.75-.75h.99854c.41357,0,.75.33691.75.75v1Zm3.25146-.75c0,.41309-.33643.75-.75.75h-1.00146v-1c0-1.24023-1.00928-2.25-2.25-2.25h-.99854c-1.24072,0-2.25,1.00977-2.25,2.25v1h-1c-.41357,0-.75-.33691-.75-.75V5.25c0-.41309.33643-.75.75-.75h7.5c.41357,0,.75.33691.75.75v9.5Z"/><circle cx="9" cy="10.00019" r="1"/><circle cx="15" cy="10.00019" r="1"/><circle cx="15" cy="13" r="1"/></svg>',
    'reusable-experiences': '<svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" focusable="false" data-nav-spectrum-icon="S2_Icon_DeviceMultiscreen_20_N.svg"><path d="M13.99979,18.50009h-5c-.41406,0-.75-.33594-.75-.75s.33594-.75.75-.75h5c.41406,0,.75.33594.75.75s-.33594.75-.75.75Z"/><path d="M16.74979,16.00009H6.24979c-1.24072,0-2.25-1.00977-2.25-2.25v-5.5c0-1.24023,1.00928-2.25,2.25-2.25h10.5c1.24072,0,2.25,1.00977,2.25,2.25v5.5c0,1.24023-1.00928,2.25-2.25,2.25ZM6.24979,7.50009c-.41357,0-.75.33691-.75.75v5.5c0,.41309.33643.75.75.75h10.5c.41357,0,.75-.33691.75-.75v-5.5c0-.41309-.33643-.75-.75-.75H6.24979Z"/><path d="M1.74979,10.50009c-.41406,0-.75-.33594-.75-.75V3.25009c0-1.24023,1.00928-2.25,2.25-2.25h10.5c1.24072,0,2.25,1.00977,2.25,2.25v.49219c0,.41406-.33594.75-.75.75s-.75-.33594-.75-.75v-.49219c0-.41309-.33643-.75-.75-.75H3.24979c-.41357,0-.75.33691-.75.75v6.5c0,.41406-.33594.75-.75.75Z"/></svg>',
    'demo-recipes': '<svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" focusable="false" data-nav-spectrum-icon="S2_Icon_Template_20_N.svg"><path d="M14.75,18H5.25c-1.24023,0-2.25-1.00928-2.25-2.25V3.25c0-1.24072,1.00977-2.25,2.25-2.25h9.5c1.24023,0,2.25,1.00928,2.25,2.25v12.5c0,1.24072-1.00977,2.25-2.25,2.25ZM5.25,2.5c-.41309,0-.75.33643-.75.75v12.5c0,.41357.33691.75.75.75h9.5c.41309,0,.75-.33643.75-.75V3.25c0-.41357-.33691-.75-.75-.75H5.25Z"/><path d="M9.65137,15.2666c-.16992,0-.34375-.03467-.5127-.10742-.5791-.25098-.87305-.85254-.71289-1.46338l.58887-2.21777h-2.13477c-.45215,0-.87012-.24512-1.09082-.63965-.2207-.39404-.21191-.87842.02441-1.26367l3.46777-5.34619c.32129-.52246.95605-.72705,1.54102-.48242.58203.24512.88086.84424.72656,1.45703l-.59863,2.29688h2.16992c.46094,0,.88281.25195,1.10059.6582.21875.40576.19629.89697-.05762,1.28174l-3.48047,5.25195c-.23047.36816-.61914.57471-1.03125.57471ZM9.42773,13.87158c-.00195.00244-.00391.00488-.00488.00732l.00488-.00732ZM7.33984,9.97803h2c.39062,0,.75195.17773.99023.48779.23926.30957.31836.70459.21777,1.08252l-.2793,1.05371,2.38672-3.60205h-2.02832c-.38965,0-.75-.17676-.98828-.48535-.23926-.30859-.32031-.70166-.22168-1.07861l.28711-1.104-2.36426,3.646ZM13.12012,9h.00977-.00977ZM10.54883,5.0293l-.00488.00732c.00195-.00244.00391-.00488.00488-.00732Z"/></svg>',
    'create-demo': '<svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" focusable="false" data-nav-spectrum-icon="S2_Icon_ProjectCreate_20_N.svg"><circle cx="16" cy="8" r=".75" stroke-width="0"/><path d="M11.5,9.875c-.7583,0-1.375-.6167-1.375-1.375s.6167-1.375,1.375-1.375,1.375.6167,1.375,1.375-.6167,1.375-1.375,1.375ZM11.5,8.125c-.20654,0-.375.16846-.375.375s.16846.375.375.375.375-.16846.375-.375-.16846-.375-.375-.375Z"/><path d="M10.59473,1.396l-.32227-.27734c-.42139-.36377-.9707-.52295-1.54102-.45068-.54248.06885-1.04443.34277-1.41309.771L1.43945,8.25977c-.78223.90723-.729,2.23877.11768,2.96875l.32275.27832c.18323.15802.39087.27588.61328.35468-.30396.38367-.49316.86206-.49316,1.38849v3c0,1.5166,1.23389,2.75,2.75,2.75h4.7251c.41406,0,.75-.33594.75-.75s-.33594-.75-.75-.75h-4.7251c-.68945,0-1.25-.56055-1.25-1.25v-3c0-.41357.33643-.75.75-.75h5.12988c.41406,0,.75-.33594.75-.75s-.33594-.75-.75-.75h-4.38513l5.71863-6.63428c.78174-.90723.729-2.23926-.11865-2.96973ZM9.57764,3.38623l-5.87939,6.8208c-.12695.14697-.29297.24072-.46729.2627-.08057.01074-.24268.01221-.37158-.09863l-.32275-.27832c-.2168-.18701-.19873-.57764.03857-.85352l5.87891-6.8208c.12695-.14697.29297-.24072.46729-.2627.02002-.00244.04492-.00488.07275-.00488.08643,0,.20166.02002.29932.104l.32227.27734c.2168.18701.19971.57812-.03809.854Z"/><path d="M8.52539,15.5c-.41406,0-.7627-.33594-.7627-.75s.32324-.75.7373-.75h.02539c.41406,0,.75.33594.75.75s-.33594.75-.75.75Z"/><path d="M14.62744,5.94678c-.104,0-.20752-.02588-.30029-.07715-.14551-.07959-.25342-.21387-.2998-.37256l-.75635-2.59229c-.09668-.33154.09375-.67871.4248-.77539l2.5918-.75635c.3335-.09717.67871.09375.77539.4248l.75635,2.5918c.09668.33154-.09375.67871-.4248.77539l-2.5918.75684c-.05762.0166-.1167.0249-.17529.0249ZM14.646,3.1543l.40625,1.39209,1.39209-.40625-.40625-1.39209-1.39209.40625Z"/><path d="M15,10.52112c-2.48529,0-4.5,2.01471-4.5,4.5s2.01471,4.5,4.5,4.5,4.5-2.01471,4.5-4.5-2.01471-4.5-4.5-4.5ZM17.5,15.646h-1.875v1.875c0,.34521-.27979.625-.625.625s-.625-.27979-.625-.625v-1.875h-1.875c-.34521,0-.625-.27979-.625-.625s.27979-.625.625-.625h1.875v-1.875c0-.34521.27979-.625.625-.625s.625.27979.625.625v1.875h1.875c.34521,0,.625.27979.625.625s-.27979.625-.625.625Z"/></svg>',
  };
  var CAPABILITIES = {
    'home-new.html': ['home', 'Home', 'Start a workflow in the Lab.', 'Lab'],
    'global-settings.html': ['settings', 'Lab settings', 'Manage access mode, sandbox and personal visibility.', 'Lab'],
    'usage-statistics.html': ['settings', 'Usage statistics', 'Owner-only aggregate usage diagnostics.', 'Lab'],
    'index.html': ['profiles', 'Find a profile', 'Inspect Adobe Experience Platform profiles.', 'Adobe Platform'],
    'schema-viewer.html': ['profiles', 'Schemas & datasets', 'Browse schemas, datasets and data.', 'Adobe Platform'],
    'audience-membership.html': ['profiles', 'Audience membership', 'Inspect profile audience membership.', 'Adobe Platform'],
    'profile-generation.html': ['profiles', 'Generate profiles', 'Create industry test profiles with an explicit action.', 'Adobe Platform'],
    'profile-generation-snowflake.html': ['profiles', 'Snowflake profiles', 'Generate and inspect CRM data; Adobe ingestion is separate.', 'Snowflake'],
    'consent.html': ['profiles', 'Consent', 'Inspect and explicitly update consent.', 'Adobe Platform'],
    'tags.html': ['profiles', 'Tags (Data Collection)', 'Configure collection and Web SDK integrations.', 'Adobe Data Collection'],
    'my-data-flows.html': ['profiles', 'Data flows & health', 'Owner-only flow monitoring and explicit create/trace tools.', 'Adobe Platform'],
    'journeys.html': ['journeys', 'AJO Journeys', 'Browse Journey Optimizer journeys.', 'Adobe AJO'],
    'event-tool.html': ['journeys', 'Send events', 'Review and explicitly send test experience events.', 'Adobe Platform'],
    'orchestrated-campaign-trigger.html': ['journeys', 'Campaign triggers', 'Explicitly trigger orchestrated campaigns.', 'Adobe AJO'],
    'webhooks.html': ['settings', 'Webhook inbox', 'Inspect incoming webhook payloads.', 'Lab'],
    'live-activities.html': ['journeys', 'Live Activities', 'Prepare and explicitly send Live Activities.', 'Adobe AJO'],
    'gmail-engagement.html': ['settings', 'Demo inbox engagement', 'Test Gmail engagement in a connected inbox.', 'Gmail'],
    'gmail-diagnostics.html': ['settings', 'Gmail diagnostics', 'Diagnose the Gmail connection.', 'Gmail'],
    'gmail-tools.html': ['settings', 'Gmail', 'Choose inbox automation or connection diagnostics.', 'Gmail'],
    'content-decision-live-edge.html': ['decisioning', 'Live Edge lab', 'Explicitly evaluate a live Edge decision.', 'Adobe AJO'],
    'decisioning-catalog.html': ['decisioning', 'Catalogue', 'Inspect and manage decisioning entities.', 'Adobe AJO'],
    'decisioning-visualiser.html': ['decisioning', 'Ranking visualiser', 'Educational ranking simulation, not a live decision.', 'Lab'],
    'experience-decisioning.html': ['decisioning', 'Overview walkthrough', 'Conceptual Decisioning walkthrough.', 'Lab'],
    'journey-arbitration-v3.html': ['decisioning', 'Journey arbitration walkthrough', 'Explore arbitration concepts.', 'Lab'],
    'brand-scraper.html': ['demos', 'Brand Scraper', 'Collect branding and build demo outputs.', 'Lab / external website'],
    'image-hosting.html': ['demos', 'Image hosting', 'Manage published CDN images and private backups.', 'Lab storage'],
    'demo-asset-library.html': ['demos', 'HTML asset library', 'Conversation-starter HTML assets, not runnable demo instances.', 'Lab storage'],
    'demo-studio.html': ['demos', 'Demo Studio', 'Edit and rebrand HTML assets.', 'Lab storage'],
    'demo-flows.html': ['demos', 'Presentation flows', 'Sequence presentation assets.', 'Lab storage'],
    'pdf-personalisation.html': ['demos', 'PDF templates & conversion', 'Generate and publish PDFs with explicit actions.', 'Lab / Adobe'],
    'eds-quickstart.html': ['demos', 'EDS site creator', 'Create an EDS demo site; GitHub and collection setup required.', 'Adobe AEM / GitHub'],
    'firebase-database.html': ['demos', 'Real-time database', 'Inspect and manage workspace demo data.', 'Lab storage'],
    'loyalty-reward-provider.html': ['settings', 'Loyalty reward provider', 'Configure reward provider integration.', 'Adobe AJO / external provider'],
    'audit-events.html': ['settings', 'Adobe audit events', 'Inspect Adobe audit events with existing access gates.', 'Adobe Platform'],
    'mcp-servers.html': ['settings', 'MCP connections', 'Connect approved agent tooling.', 'Lab / Adobe'],
    'architecture.html': ['architecture', 'Whiteboard', 'Build an architecture diagram.', 'Lab'],
    'aep-architecture-apps.html': ['architecture', 'AEP & Apps reference', 'Explore reference architecture.', 'Lab'],
  };
  var ROUTE_ALIASES = {
    'home.html': 'home-new.html',
    'journey-arbitration.html': 'journey-arbitration-v3.html',
    'journey-arbitration-v2.html': 'journey-arbitration-v3.html',
    'etihad-ipad.html': 'ipad-demo.html',
    'call-center-demo-apalmer.html': 'call-centre-demo-v1.html',
    'miral/wbworld-demo.html': 'wb-world-abu-dhabi/index.html',
    'miral/seaworld-demo.html': 'seaworld-abu-dhabi/index.html',
    'miral/ferrariworld-demo.html': 'ferrari-world-abu-dhabi/index.html',
  };

  function traverse(entries, visit, parents) {
    (entries || []).forEach(function (entry) {
      var lineage = parents || [];
      if (entry.href) visit(entry, lineage);
      ['items', 'subgroups', 'channels'].forEach(function (key) {
        if (entry[key]) traverse(entry[key], visit, lineage.concat(entry));
      });
    });
  }

  function route(href) {
    var raw = String(href || '').trim();
    if (!raw || /[\\\u0000-\u0020]/.test(raw) || /(^|\/)\.\.(\/|$)/.test(raw.split(/[?#]/)[0])) {
      throw new Error('Invalid navigation URL: ' + raw);
    }
    var url = new URL(raw, 'https://lab.invalid/profile-viewer/');
    if (url.origin !== 'https://lab.invalid' ||
        !(url.pathname.indexOf('/profile-viewer/') === 0 || url.pathname === '/atlantis')) {
      throw new Error('Navigation URL outside Lab: ' + raw);
    }
    url.searchParams.delete('v');
    return url.pathname + url.search + url.hash;
  }

  function cleanLabel(label) {
    return String(label || '').replace(/\s*\(in development\)\s*$/i, '').trim();
  }

  function nameKey(value) {
    return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  function customerGroups(records) {
    var groups = new Map();
    records.forEach(function (record) {
      var key = nameKey(record.brand) || record.familyId || record.id;
      if (!groups.has(key)) groups.set(key, { label: record.brand || record.label, records: [] });
      groups.get(key).records.push(record);
    });
    return Array.from(groups.values());
  }

  function staticRecord(item, parents) {
    var canonical = route(item.href);
    var path = canonical.split(/[?#]/)[0].replace(/^\/profile-viewer\//, '');
    var capability = CAPABILITIES[path];
    var legacyGroup = parents.find(function (p) { return p.group; });
    var family = parents.find(function (p) { return p.label; });
    var inDemos = legacyGroup && legacyGroup.id === 'demos';
    if (!capability && !inDemos) throw new Error('Unclassified destination: ' + item.href);
    var groupId = capability ? capability[0] : 'demos';
    var group = GROUPS.find(function (g) { return g.id === groupId; });
    var familyLabel = family ? cleanLabel(family.label) : '';
    var reusable = item.collection === 'reusable-experiences' ||
      inDemos && ['Brand Visibility', 'iPad', 'Call Centre', 'Social'].indexOf(familyLabel) !== -1;
    var channelParent = parents.slice().reverse().find(function (p) {
      return p.label && p !== family && !p.group;
    });
    var label = capability ? capability[1] : cleanLabel(item.label);
    if (inDemos && familyLabel && label.toLowerCase().indexOf(familyLabel.toLowerCase()) === -1) {
      label = familyLabel + ' - ' + label;
    }
    var subtype = /concept/.test(path) && !/coworker/.test(path) ? 'concept'
      : /coworker|arm-journey/.test(path) ? 'story' : 'demo';
    var record = Object.assign({}, item, {
      id: item.id || 'nav:' + canonical,
      route: canonical,
      label: label,
      aliases: [cleanLabel(item.label), familyLabel].filter(Boolean),
      purpose: capability ? capability[2] : subtype === 'demo'
        ? 'Customer-specific demo; runtime setup must be checked separately.'
        : 'Concept or presentation story; not verified live activation.',
      provider: capability ? capability[3] : 'Demo-specific integrations',
      groupId: groupId,
      group: group ? group.group : 'Home',
      collection: reusable ? 'reusable-experiences' : inDemos ? 'customer-demos' : '',
      familyId: family ? family.id : '',
      brand: inDemos && !reusable ? familyLabel : '',
      channel: item.channel || (channelParent ? channelParent.label : reusable ? familyLabel : 'Web'),
      subtype: inDemos || reusable ? subtype : 'capability',
    });
    if (canonical === '/atlantis') record.sourceFiles = ['web/atlantis.html', 'web/assets/atlantis/'];
    if (reusable && !capability) {
      record.purpose = familyLabel === 'Social'
        ? 'Presenter mock. Common RTDB branding and real social activation are not established.'
        : familyLabel === 'Brand Visibility' ? 'Experimental reference experience.'
          : 'Reusable experience with the shared RTDB branding helper.';
    }
    if (/^(lloyds|jet2)-loyalty-demo\.html$/.test(path)) record.recipeId = 'loyalty.v1';
    if (/^(tui|cp)-decisioning-demo\.html$/.test(path)) record.recipeId = 'decisioning.v1';
    record.aliases = record.aliases.concat(Object.keys(ROUTE_ALIASES).filter(function (alias) {
      return ROUTE_ALIASES[alias] === path;
    }));
    return record;
  }

  function landing(id, label, query, purpose) {
    return {
      id: id, href: 'demo-discovery.html' + query, route: route('demo-discovery.html' + query),
      label: label, aliases: [], purpose: purpose, provider: 'Lab', groupId: 'demos',
      group: 'Demos & assets', collection: '', subtype: 'discovery', allowWorkspace: true,
      ico: COLLECTION_ICONS[id],
    };
  }

  function generatedRecords(entries) {
    var out = [];
    (entries || []).forEach(function (entry) {
      if (!entry || !entry.href) throw new Error('Generated demo requires a primary href');
      if (entry.variants && !Array.isArray(entry.variants)) throw new Error('Generated variants must be an array');
      if (entry.demoMeta && (typeof entry.demoMeta !== 'object' || Array.isArray(entry.demoMeta))) {
        throw new Error('Generated demoMeta must be an object');
      }
      ['owners', 'sandboxes'].forEach(function (key) {
        var values = entry.demoMeta && entry.demoMeta[key];
        if (typeof values !== 'undefined' && (!Array.isArray(values) || !values.every(function (value) {
          return typeof value === 'string' && value.trim();
        }))) throw new Error('Generated demoMeta.' + key + ' must be a string array');
      });
      ['id', 'label', 'customerName', 'brand', 'fileSlug', 'recipeId', 'instanceId', 'bindingRef', 'channel'].forEach(function (key) {
        if (typeof entry[key] !== 'undefined' && typeof entry[key] !== 'string') {
          throw new Error('Generated ' + key + ' must be a string');
        }
      });
      var collection = entry.collection || 'customer-demos';
      if (COLLECTIONS.indexOf(collection) === -1) throw new Error('Invalid generated collection');
      var explicitVariants = new Map();
      (entry.variants || []).forEach(function (variant) {
        if (!variant || typeof variant.href !== 'string') throw new Error('Generated variant requires an href');
        var key = route(variant.href);
        var prior = explicitVariants.get(key);
        if (prior && ['id', 'label', 'channel'].some(function (field) { return prior[field] !== variant[field]; })) {
          throw new Error('Conflicting generated variant: ' + key);
        }
        explicitVariants.set(key, variant);
      });
      var primaryRoute = route(entry.href);
      var suppliedPrimary = (entry.variants || []).find(function (variant) {
        return variant && route(variant.href) === primaryRoute;
      });
      var variants = [Object.assign({ href: entry.href, label: entry.label, channel: entry.channel || 'Web' }, suppliedPrimary)]
        .concat(entry.variants || []);
      var seen = {};
      variants.forEach(function (variant) {
        if (!variant || typeof variant.href !== 'string') throw new Error('Generated variant requires an href');
        ['id', 'label', 'channel'].forEach(function (key) {
          if (typeof variant[key] !== 'undefined' && typeof variant[key] !== 'string') {
            throw new Error('Generated variant ' + key + ' must be a string');
          }
        });
        var canonical = route(variant.href);
        if (seen[canonical]) return;
        seen[canonical] = true;
        var label = String(variant.label || entry.label || entry.customerName || entry.fileSlug || 'Generated demo');
        var family = String(entry.id || entry.fileSlug || canonical);
        out.push({
          id: variant.id || 'generated:' + canonical,
          href: variant.href, route: canonical, label: label, aliases: [entry.customerName || '', entry.brand || ''],
          purpose: 'Generated demo instance; check its configured setup before live use.',
          provider: 'Demo-specific integrations', groupId: 'demos', group: 'Demos & assets',
          collection: collection, familyId: family, brand: entry.brand || entry.customerName || entry.label || '',
          channel: variant.channel || 'Web', subtype: 'demo',
          recipeId: entry.recipeId || '', recipeVersion: entry.recipeVersion || '',
          instanceId: entry.instanceId || '', revision: entry.revision || '',
          bindingRef: entry.bindingRef || '',
          navHideKey: 'bsDemo_' + String(entry.fileSlug || family).replace(/[^a-z0-9]+/gi, '_'),
          demoMeta: entry.demoMeta || { source: 'brand_scraper' },
          onlyUserEmails: entry.onlyUserEmails,
          onlySandboxContains: entry.onlySandboxContains,
          allowWorkspace: entry.allowWorkspace === true,
          inDevelopment: entry.inDevelopment === true,
        });
      });
    });
    return out;
  }

  function reconcile(staticEntry, generated) {
    var names = [staticEntry.brand, staticEntry.label].concat(staticEntry.aliases || []).map(nameKey);
    if (staticEntry.collection !== 'customer-demos' || generated.collection !== staticEntry.collection ||
        staticEntry.subtype !== 'demo' || !nameKey(generated.brand) || names.indexOf(nameKey(generated.brand)) === -1) {
      throw new Error('Conflicting static/generated navigation URL: ' + generated.route);
    }
    var merged = Object.assign({}, generated, staticEntry);
    var staticMeta = staticEntry.demoMeta || {};
    var generatedMeta = generated.demoMeta || {};
    ['owners', 'sandboxes'].forEach(function (key) {
      if (staticMeta[key] && generatedMeta[key] &&
          JSON.stringify(staticMeta[key].slice().sort()) !== JSON.stringify(generatedMeta[key].slice().sort())) {
        throw new Error('Conflicting navigation ' + key + ': ' + generated.route);
      }
    });
    ['onlyUserEmails', 'onlySandboxContains', 'recipeId', 'instanceId', 'bindingRef'].forEach(function (key) {
      if (staticEntry[key] && generated[key] &&
          JSON.stringify([].concat(staticEntry[key]).sort()) !== JSON.stringify([].concat(generated[key]).sort())) {
        throw new Error('Conflicting navigation ' + key + ': ' + generated.route);
      }
      if (!staticEntry[key] && generated[key]) merged[key] = generated[key];
    });
    merged.demoMeta = Object.assign({}, staticMeta, generatedMeta);
    merged.aliases = Array.from(new Set(staticEntry.aliases.concat(generated.aliases, generated.label)));
    merged.visibilityAliases = [{ id: generated.id, navHideKey: generated.navHideKey }];
    merged.inDevelopment = !!(staticEntry.inDevelopment || generated.inDevelopment);
    // A generated alias must never make an existing destination workspace-accessible.
    merged.allowWorkspace = staticEntry.allowWorkspace === true && generated.allowWorkspace === true;
    return merged;
  }

  function create(nav, generated) {
    var out = [];
    traverse(nav, function (item, parents) { out.push(staticRecord(item, parents)); });
    out.push(landing('customer-demos', 'Customer demos', '?collection=customer-demos', 'Browse branded demos and all channel variants.'));
    out.push(landing('reusable-experiences', 'Reusable experiences', '?collection=reusable-experiences', 'Browse shared iPad, Call Centre, Social and Brand Visibility experiences.'));
    out.push(landing('demo-recipes', 'Demo recipes', '?collection=demo-recipes', 'Canonical Loyalty and Decisioning recipes, not customer instances.'));
    out.push(landing('create-demo', 'Create a demo', '?collection=demo-recipes&create=1', 'Choose a supported recipe, then use the existing branding/build path.'));
    ['loyalty', 'decisioning'].forEach(function (recipe) {
      var record = landing('recipe:' + recipe + '.v1', recipe === 'loyalty' ? 'Loyalty recipe' : 'Decisioning recipe',
        '?collection=demo-recipes&recipe=' + recipe + '.v1', 'Canonical recipe reference. Preview and creation do not establish live readiness.');
      record.collection = 'demo-recipes';
      record.recipeId = recipe + '.v1';
      record.recipeVersion = 1;
      record.subtype = 'recipe';
      out.push(record);
    });
    var generatedIds = new Set();
    var generatedRoutes = new Set();
    var families = new Map();
    var additions = generatedRecords(generated);
    additions.forEach(function (record) {
      if (generatedIds.has(record.id)) throw new Error('Duplicate navigation ID: ' + record.id);
      if (generatedRoutes.has(record.route)) throw new Error('Duplicate navigation URL: ' + record.route);
      generatedIds.add(record.id);
      generatedRoutes.add(record.route);
      if (out.some(function (item) { return item.id === record.id && item.route !== record.route; })) {
        throw new Error('Duplicate navigation ID: ' + record.id);
      }
      var index = out.findIndex(function (item) { return item.route === record.route; });
      if (index === -1) return;
      var existing = out[index];
      if (families.has(record.familyId) && families.get(record.familyId).familyId !== existing.familyId) {
        throw new Error('Conflicting generated family: ' + record.familyId);
      }
      out[index] = reconcile(existing, record);
      families.set(record.familyId, existing);
    });
    additions.forEach(function (record) {
      if (out.some(function (item) { return item.route === record.route; })) return;
      var family = families.get(record.familyId);
      if (family) record = Object.assign({}, record, {
        familyId: family.familyId, brand: family.brand,
        onlyUserEmails: family.onlyUserEmails || record.onlyUserEmails,
        onlySandboxContains: family.onlySandboxContains || record.onlySandboxContains,
        allowWorkspace: family.allowWorkspace === true && record.allowWorkspace === true,
        inDevelopment: !!(family.inDevelopment || record.inDevelopment),
      });
      out.push(record);
    });
    out.filter(function (record) { return record.hub === true; }).forEach(function (hub) {
      hub.members = out.filter(function (record) { return record.hubHref === hub.href; });
      if (!hub.members.length || hub.members.some(function (record) { return record.hub; })) {
        throw new Error('Navigation hub requires non-hub destinations: ' + hub.href);
      }
    });
    var defaultIcon = out.find(function (record) { return record.href === 'brand-scraper.html'; });
    var ids = {};
    var routes = {};
    out.forEach(function (record) {
      if (!record.ico && defaultIcon) record.ico = defaultIcon.ico;
      if (ids[record.id]) throw new Error('Duplicate navigation ID: ' + record.id);
      if (routes[record.route]) throw new Error('Duplicate navigation URL: ' + record.route);
      ids[record.id] = true;
      routes[record.route] = true;
    });
    return out;
  }

  function find(records, href) {
    var canonical;
    try { canonical = route(href); } catch (e) { return null; }
    var path = canonical.replace(/^\/profile-viewer\//, '');
    if (path.split('?')[0] === 'demo-recipe-create.html') {
      return records.find(function (record) { return record.id === 'demo-recipes'; }) || null;
    }
    if (ROUTE_ALIASES[path]) canonical = route(ROUTE_ALIASES[path]);
    var exact = records.find(function (record) { return record.route === canonical; });
    if (exact) return exact;
    // Unknown query parameters must not resolve to a different meaningful variant.
    return null;
  }

  function eligible(record, context, options) {
    var ctx = context || {};
    var opts = options || {};
    if (record.onlyUserEmails) {
      var allow = [].concat(record.onlyUserEmails).map(function (v) { return String(v).toLowerCase(); });
      if (!(ctx.emails || []).some(function (email) { return allow.indexOf(String(email).toLowerCase()) !== -1; })) return false;
    }
    if (ctx.workspace && !record.allowWorkspace) return false;
    if (record.onlySandboxContains && [].concat(record.onlySandboxContains).length && ![].concat(record.onlySandboxContains).some(function (part) {
      return ctx.sandbox && String(ctx.sandbox).toLowerCase().indexOf(String(part).toLowerCase()) !== -1;
    })) return false;
    if (record.hub && !(record.members || []).some(function (member) { return eligible(member, ctx, opts); })) return false;
    if (opts.ignorePreferences) return true;
    if (ctx.hidden && (ctx.hidden(record) || (record.visibilityAliases || []).some(function (alias) {
      return ctx.hidden(alias);
    }) || ((record.collection || record.subtype === 'discovery') &&
        ctx.hidden({ navHideKey: 'demos' })))) return false;
    if (!ctx.workspace && record.inDevelopment && !ctx.experimental) return false;
    if (record.collection === 'customer-demos' && record.demoMeta) {
      var mode = ctx.visibility || 'all';
      if (mode !== 'all') {
        var meta = record.demoMeta;
        var owners = meta.owners;
        var sandboxMatch = !!(ctx.sandbox && meta.sandboxes && meta.sandboxes.indexOf(ctx.sandbox) !== -1);
        var mine = !Array.isArray(owners) || (!!ctx.owner && owners.some(function (owner) {
          return String(owner).toLowerCase() === ctx.owner;
        }) && (!meta.sandboxes || !meta.sandboxes.length || sandboxMatch));
        if (!mine && !(mode === 'mine_sandbox' && sandboxMatch)) return false;
      }
    }
    return true;
  }

  return { groups: GROUPS, collections: COLLECTIONS, routeAliases: ROUTE_ALIASES, traverse: traverse, route: route,
    create: create, find: find, eligible: eligible, generatedRecords: generatedRecords, customerGroups: customerGroups };
});
