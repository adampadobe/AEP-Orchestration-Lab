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
    'webhooks.html': ['journeys', 'Webhook inbox', 'Inspect incoming webhook payloads.', 'Lab'],
    'live-activities.html': ['journeys', 'Live Activities', 'Prepare and explicitly send Live Activities.', 'Adobe AJO'],
    'gmail-engagement.html': ['journeys', 'Demo inbox engagement', 'Test Gmail engagement in a connected inbox.', 'Gmail'],
    'gmail-diagnostics.html': ['settings', 'Gmail diagnostics', 'Diagnose the Gmail connection.', 'Gmail'],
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
    'firebase-database.html': ['settings', 'Demo data (RTDB)', 'Inspect and manage workspace demo data.', 'Lab storage'],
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
    var reusable = inDemos && ['Brand Visibility', 'iPad', 'Call Centre', 'Social'].indexOf(familyLabel) !== -1;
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
      collection: inDemos ? reusable ? 'reusable-experiences' : 'customer-demos' : '',
      familyId: family ? family.id : '',
      brand: inDemos && !reusable ? familyLabel : '',
      channel: channelParent ? channelParent.label : reusable ? familyLabel : 'Web',
      subtype: inDemos ? subtype : 'capability',
    });
    if (canonical === '/atlantis') record.sourceFiles = ['web/atlantis.html', 'web/assets/atlantis/'];
    if (reusable) {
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
      ['id', 'label', 'customerName', 'brand', 'fileSlug', 'recipeId', 'instanceId', 'bindingRef'].forEach(function (key) {
        if (typeof entry[key] !== 'undefined' && typeof entry[key] !== 'string') {
          throw new Error('Generated ' + key + ' must be a string');
        }
      });
      var collection = entry.collection || 'customer-demos';
      if (COLLECTIONS.indexOf(collection) === -1) throw new Error('Invalid generated collection');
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

  function create(nav, generated) {
    var out = [];
    traverse(nav, function (item, parents) { out.push(staticRecord(item, parents)); });
    out.push(landing('customer-demos', 'Customer demos', '?collection=customer-demos', 'Browse branded demos and all channel variants.'));
    out.push(landing('reusable-experiences', 'Reusable experiences', '?collection=reusable-experiences', 'Browse shared iPad, Call Centre and Social presenters.'));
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
    out = out.concat(generatedRecords(generated));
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
    if (opts.ignorePreferences) return true;
    if (ctx.hidden && (ctx.hidden(record) || ((record.collection || record.subtype === 'discovery') &&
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
    create: create, find: find, eligible: eligible, generatedRecords: generatedRecords };
});
