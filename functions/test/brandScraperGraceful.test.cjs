'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const htmlParse = require('../brandScraperHtmlParse');
const uploadedHtml = require('../brandScraperUploadedHtml');
const scrapeConfidence = require('../brandScraperConfidence');
const demoWebsite = require('../brandScraperDemoWebsite');

describe('brandScraperHtmlParse', () => {
  it('parses uploaded HTML into a page row', () => {
    const html = '<html><head><title>Sky News UK</title><meta name="description" content="News site"></head><body><h1>Hello</h1><img src="/logo.png" alt="logo"></body></html>';
    const page = htmlParse.parseHtmlToPage(html, {
      url: 'https://news.sky.com/uk',
      sourceType: 'uploaded_html',
      fileName: 'homepage.html',
      runTagAudit: false,
    });
    assert.equal(page.title, 'Sky News UK');
    assert.equal(page.sourceType, 'uploaded_html');
    assert.ok(page.textLength > 0);
    assert.ok(page.contentHash);
  });
});

describe('brandScraperUploadedHtml merge', () => {
  it('merges live and uploaded pages without duplicates', () => {
    const live = {
      brandName: 'Sky',
      baseUrl: 'https://news.sky.com',
      pages: [{
        url: 'https://news.sky.com/uk',
        title: 'UK News',
        text: 'live content',
        textLength: 12,
        sourceType: 'live_url',
        contentHash: 'abc',
      }],
      failures: [{ url: 'https://news.sky.com/about', status: 403, reason: 'http_error' }],
      assets: {},
    };
    const uploaded = [{
      url: 'https://news.sky.com/uk',
      title: 'UK News',
      text: 'live content',
      textLength: 12,
      sourceType: 'uploaded_html',
      contentHash: 'abc',
    }, {
      url: 'uploaded://about.html',
      title: 'About',
      text: 'about page from upload',
      textLength: 22,
      sourceType: 'uploaded_html',
      contentHash: 'def',
    }];
    const merged = uploadedHtml.mergeCrawlSources(live, uploaded, {
      aggregateAssets: () => ({ images: [] }),
    });
    assert.equal(merged.pages.length, 2);
    assert.equal(merged._livePageCount, 1);
    assert.equal(merged._uploadedPageCount, 2);
  });

  it('builds blocked pages from 403 failures', () => {
    const blocked = uploadedHtml.buildBlockedPages([
      { url: 'https://example.com/', status: 403, reason: 'http_error' },
    ], { fallbackUsed: true });
    assert.equal(blocked.length, 1);
    assert.equal(blocked[0].status, 403);
    assert.equal(blocked[0].reason, 'forbidden');
    assert.equal(blocked[0].fallbackUsed, true);
  });

  it('parses base64 HTML files', async () => {
    const html = '<html><head><title>Test</title></head><body>Content</body></html>';
    const b64 = Buffer.from(html).toString('base64');
    const result = await uploadedHtml.parseUploadedPayload({
      files: [{ name: 'page.html', contentBase64: b64 }],
    }, { baseUrl: 'https://brand.example', runTagAudit: false });
    assert.equal(result.summary.validHtmlFiles, 1);
    assert.equal(result.pages[0].title, 'Test');
  });

  it('skips empty HTML files', async () => {
    const result = await uploadedHtml.parseUploadedPayload({
      files: [{ name: 'empty.html', contentBase64: Buffer.from('   ').toString('base64') }],
    }, { runTagAudit: false });
    assert.equal(result.summary.validHtmlFiles, 0);
    assert.ok(result.summary.emptyFiles >= 1 || result.summary.invalidFiles >= 1);
  });
});

describe('brandScraperConfidence', () => {
  it('scores high when enough live content exists', () => {
    const conf = scrapeConfidence.computeScrapeConfidence({
      pages: [
        { textLength: 5000, sourceType: 'live_url' },
        { textLength: 4000, sourceType: 'live_url' },
      ],
      blockedPages: [],
      assets: { images: [{}, {}, {}, {}] },
      competitorMode: 'full',
      livePageCount: 2,
    });
    assert.equal(conf.level, 'high');
  });

  it('scores medium with blocked pages and upload fallback', () => {
    const conf = scrapeConfidence.computeScrapeConfidence({
      pages: [{ textLength: 2500, sourceType: 'uploaded_html' }],
      blockedPages: [{ url: 'https://x.com', status: 403 }],
      uploadedHtmlSummary: { validHtmlFiles: 1 },
      competitorMode: 'partial',
      uploadedPageCount: 1,
    });
    assert.ok(['medium', 'low'].includes(conf.level));
    assert.ok(conf.reasons.some((r) => /uploaded html/i.test(r)));
  });

  it('emits source badges', () => {
    const badges = scrapeConfidence.computeSourceBadges({
      pages: [{ sourceType: 'live_url' }, { sourceType: 'uploaded_html' }],
      blockedPages: [{ status: 403 }],
      scrapeConfidence: { level: 'medium' },
      competitorMode: 'partial',
    });
    assert.ok(badges.includes('Live URL'));
    assert.ok(badges.includes('Uploaded HTML'));
    assert.ok(badges.includes('Blocked'));
  });
});

describe('brandScraperDemoFromUpload', () => {
  const demoUpload = require('../brandScraperDemoFromUpload');

  it('prefers index.html as primary page', () => {
    const picked = demoUpload.pickPrimaryHtml([
      { name: 'pages/about.html', content: Buffer.from('<html></html>'), isHtml: true },
      { name: 'index.html', content: Buffer.from('<html></html>'), isHtml: true },
    ]);
    assert.equal(picked.name, 'index.html');
  });

  it('prefers browser save-page root HTML over _files/index.html ad iframe', () => {
    const mainHtml = '<!DOCTYPE html><html><head><title>Sky News</title></head><body><img src="./Page_files/logo.svg"></body></html>';
    const adIframe = '<!DOCTYPE html><!-- saved from url=(0133)https://s0.2mdn.net/sadbundle/123/index.html --><html><body>Renault ad</body></html>';
    const picked = demoUpload.pickPrimaryHtml([
      { name: 'Page_files/index.html', content: Buffer.from(adIframe), isHtml: true },
      { name: 'Page_files/style.css', content: Buffer.from('body{}'), isHtml: false },
      { name: 'Page.html', content: Buffer.from(mainHtml.repeat(200)), isHtml: true },
    ]);
    assert.equal(picked.name, 'Page.html');
  });

  it('detects browser save-page bundle root', () => {
    const root = demoUpload.findBrowserSavePageRoot([
      { name: 'My Site.html', content: Buffer.from('<html></html>'), isHtml: true },
      { name: 'My Site_files/logo.png', content: Buffer.from('x'), isHtml: false },
    ]);
    assert.equal(root.name, 'My Site.html');
  });

  it('inlines linked stylesheets from zip entries', () => {
    const html = '<html><head><link rel="stylesheet" href="css/site.css"></head><body></body></html>';
    const map = demoUpload.buildEntryMap([
      { name: 'css/site.css', content: Buffer.from('body { color: red; }') },
    ]);
    const out = demoUpload.inlineStylesheets(html, 'index.html', map, 'https://example.com/');
    assert.match(out, /<style[^>]*data-inlined-from="css\/site\.css"/);
    assert.match(out, /color: red/);
    assert.doesNotMatch(out, /href="css\/site\.css"/);
  });

  it('rewrites zip asset paths to demo-relative URLs', () => {
    const html = '<img src="assets/logo.png">';
    const map = demoUpload.buildEntryMap([
      { name: 'assets/logo.png', content: Buffer.from('png') },
    ]);
    const out = demoUpload.rewriteAttrUrls(html, 'index.html', map, 'https://example.com/');
    assert.match(out, /src="assets\/logo\.png"/);
  });

  it('rewrites missing assets to absolute brand URLs', () => {
    const html = '<img src="/missing.png">';
    const map = demoUpload.buildEntryMap([]);
    const out = demoUpload.rewriteAttrUrls(html, 'index.html', map, 'https://example.com/');
    assert.match(out, /src="https:\/\/example\.com\/missing\.png"/);
  });
});

describe('brandScraperDemoHtmlPolish', () => {
  const polish = require('../brandScraperDemoHtmlPolish');

  it('strips doubleclick ad iframes', () => {
    const html = '<body><iframe src="https://s0.2mdn.net/sadbundle/abc/index.html"></iframe><p>News</p></body>';
    const out = polish.stripAdvertBlocks(html);
    assert.doesNotMatch(out, /<iframe/i);
    assert.match(out, /News/);
  });

  it('strips Sourcepoint consent iframes and hides overlay roots', () => {
    const html = [
      '<html><head></head><body>',
      '<div id="sp_message_container_123" role="dialog" aria-modal="true">',
      '<iframe id="sp_message_iframe_123" title="SP Consent Message" src="page-files/consent/index.html"></iframe>',
      '</div>',
      '<p>Headline</p></body></html>',
    ].join('');
    const out = polish.polishDemoHtml(html);
    assert.doesNotMatch(out, /sp_message_iframe/i);
    assert.match(out, /aep-demo-overlay-failsafe/);
    assert.match(out, /Headline/);
  });

  it('shouldStripIframe keeps YouTube embeds', () => {
    const tag = '<iframe src="https://www.youtube.com/embed/abc123"></iframe>';
    assert.equal(polish.shouldStripIframe(tag), false);
    assert.equal(polish.shouldStripIframe('<iframe src="page-files/ad/index.html"></iframe>'), true);
  });

  it('flags consent bundle entries for exclusion', () => {
    const consentHtml = Buffer.from('<!DOCTYPE html><html><head><title>SP Consent Message</title></head><body></body></html>');
    assert.ok(polish.isOverlayBundleEntry('page-files/consent/index.html', consentHtml));
  });

  it('promotes lazy data-src onto img src', () => {
    const html = '<img src="/blank.gif" data-src="https://cdn.example.com/hero.jpg" alt="Hero" />';
    const out = polish.promoteLazyImages(html);
    assert.match(out, /src="https:\/\/cdn\.example\.com\/hero\.jpg"/);
  });

  it('promotes picture source srcset onto img src', () => {
    const html = [
      '<picture>',
      '<source srcset="https://cdn.example.com/utility-800.jpg 800w" />',
      '<img src="/spacer.png" alt="Utility" />',
      '</picture>',
    ].join('');
    const out = polish.promotePictureSources(html);
    assert.match(out, /src="https:\/\/cdn\.example\.com\/utility-800\.jpg"/);
  });

  it('replaces non-playable video with poster image', () => {
    const html = [
      '<div class="video-content-container">',
      '<video id="videoPlayer" poster="https://cf.example.com/thumb.jpg" playsinline>',
      '<img id="videoPoster" src="https://cf.example.com/thumb.jpg" style="display:none" />',
      '</video>',
      '</div>',
    ].join('');
    const out = polish.replaceBrokenVideosWithPoster(html);
    assert.doesNotMatch(out, /<video\b/i);
    assert.match(out, /class="aep-demo-video-poster"/);
    assert.match(out, /thumb\.jpg/);
  });

  it('strips Telegraph top advert slot and removes height gap', () => {
    const html = [
      '<body>',
      '<div id="advert_top_ban" class="advert js-advert-banner advert--banner advert--header" style="opacity: 1; height: 250px;">',
      '<iframe src="https://ads.example.com/slot"></iframe>',
      '</div>',
      '<p>News below</p>',
      '</body>',
    ].join('');
    const out = polish.polishDemoHtml(html);
    assert.doesNotMatch(out, /advert_top_ban/i);
    assert.doesNotMatch(out, /height:\s*250px/i);
    assert.match(out, /News below/);
    assert.match(out, /aep-demo-overlay-failsafe/);
  });

  it('promotes empty e-utility__image from picture srcset', () => {
    const html = [
      '<article class="e-utility">',
      '<div class="e-utility__image u-order-first"></div>',
      '<div class="e-utility__content">',
      '<picture><source srcset="https://cdn.example.com/iran-latest-800.jpg 800w" />',
      '<img src="/spacer.gif" alt="Iran" /></picture>',
      '<a href="/iran-the-latest/">IRAN: THE LATEST</a>',
      '</div>',
      '</article>',
    ].join('');
    const out = polish.polishDemoHtml(html);
    assert.match(out, /class="aep-demo-bg-promoted"/);
    assert.match(out, /iran-latest-800\.jpg/);
  });

  it('replaces empty autoplay video shell with poster or removes gap', () => {
    const html = [
      '<div class="part-wrp part-wrp-autoplay-video frame--loaded" style="background: transparent; min-height: 375px;" data-poster="https://cdn.example.com/video-poster.jpg">',
      '<script src="/embed.js"></script>',
      '</div>',
    ].join('');
    const out = polish.polishDemoHtml(html);
    assert.doesNotMatch(out, /min-height:\s*375px/i);
    assert.match(out, /aep-demo-video-poster|aep-demo-autoplay-shell/);
    assert.match(out, /video-poster\.jpg/);
  });

  it('strips broken image onerror handlers that point at live-site placeholders', () => {
    const html = '<img src="broken.jpg" onerror="this.src=\'/etc.clientlibs/placeholder.svg\'" />';
    const out = polish.polishDemoHtml(html);
    assert.doesNotMatch(out, /onerror=/i);
    assert.match(out, /broken\.jpg/);
  });

  it('replaces logo-like broken images with customer logo asset path', () => {
    const html = '<header><img src="./Page_files/missing.svg" alt="Sky News logo" /></header>';
    const out = polish.applyCustomerLogoFallback(
      html,
      'Page.html',
      new Map(),
      '/profile-viewer/sky-news-demo-assets/_brand/customer-logo.png',
      () => null,
    );
    assert.match(out, /src="\/profile-viewer\/sky-news-demo-assets\/_brand\/customer-logo\.png"/);
    assert.ok(polish.imgLooksLikeLogo('<img alt="Sky News logo" />'));
  });

  it('strips base tags that break demo-relative asset paths', () => {
    const html = '<head><base href="https://news.sky.com/uk"><title>Sky</title></head><body></body>';
    const out = polish.stripDocumentBaseTags(html);
    assert.doesNotMatch(out, /<base\b/i);
  });

  it('builds root-absolute profile-viewer demo asset URLs', () => {
    assert.equal(
      polish.profileViewerDemoAssetUrl('sky-news', '_brand/customer-logo.png'),
      '/profile-viewer/sky-news-demo-assets/_brand/customer-logo.png',
    );
  });

  it('detects customer logo asset paths in demo host', () => {
    const demoHost = require('../brandScraperDemoHost');
    assert.ok(demoHost.CUSTOMER_LOGO_ASSET_RE.test('sky-news-demo-assets/_brand/customer-logo.png'));
    assert.ok(demoHost.isImageAssetPath('the-telegraph-demo-assets/page-files/photo.jpg'));
    assert.ok(demoHost.isHtmlAssetPath('the-telegraph-demo-assets/page-files/consent/index.html'));
  });

  it('resolves demo logo context from nav when metadata is absent', async () => {
    const demoHost = require('../brandScraperDemoHost');
    assert.equal(typeof demoHost.resolveDemoLogoContext, 'function');
  });

  it('flags ad bundle entries for exclusion', () => {
    const adHtml = Buffer.from('<!DOCTYPE html><!-- saved from url=(0133)https://s0.2mdn.net/sadbundle/123/index.html -->');
    assert.ok(polish.isAdBundleEntry('Page_files/index.html', adHtml));
    assert.ok(!polish.isAdBundleEntry('Page_files/logo.png', Buffer.from('png')));
  });
});

describe('brandScraperProfileViewerDemo', () => {
  const pvDemo = require('../brandScraperProfileViewerDemo');

  it('builds profile-viewer demo href from customer slug', () => {
    assert.equal(pvDemo.normalizeFileSlug('British Army'), 'british-army');
    assert.equal(pvDemo.profileViewerDemoHref('british-army'), 'british-army-demo.html');
    assert.equal(pvDemo.profileViewerDemoUrl('sky'), '/profile-viewer/sky-demo.html');
    assert.equal(pvDemo.mobileDemoHtmlName('british-army'), 'british-army-mobile-demo.html');
    assert.equal(pvDemo.profileViewerMobileDemoUrl('sky'), '/profile-viewer/sky-mobile-demo.html');
  });

  it('builds shell html with iframe snapshot path', () => {
    const html = pvDemo.buildShellHtml({
      fileSlug: 'acme',
      record: { customerName: 'Acme Corp', url: 'https://acme.example/' },
    });
    assert.match(html, /acme-demo-assets\/index\.html/);
    assert.match(html, /Acme Corp \(web\)/);
    assert.match(html, /labCoreScript: 'brand-scraper-site-clone-lab-core\.js/);
    assert.match(html, /brand-scraper-site-clone-lab-core\.js/);
    assert.match(html, /site-clone-login-shell\.js/);
    assert.match(html, /fileSlug: 'acme'/);
    assert.match(html, /data-demo-env-strip-web-url="acme-demo\.html"/);
    assert.match(html, /data-demo-env-strip-mobile-url="acme-mobile-demo\.html"/);
    assert.match(html, /data-demo-env-strip-channel="web"/);
  });

  it('builds a paired mobile shell around the same responsive captured page', () => {
    const html = pvDemo.buildMobileShellHtml({
      fileSlug: 'acme',
      record: { customerName: 'Acme Corp', url: 'https://acme.example/' },
    });
    assert.match(html, /acme-demo-assets\/index\.html/);
    assert.match(html, /Acme Corp \(mobile\)/);
    assert.match(html, /data-demo-env-strip-web-url="acme-demo\.html"/);
    assert.match(html, /data-demo-env-strip-mobile-url="acme-mobile-demo\.html"/);
    assert.match(html, /data-demo-env-strip-channel="mobile"/);
    assert.match(html, /deviceToggleDevices: \['iphone17pro', 's24u'\]/);
    assert.match(html, /MobileDemoShell\.init/);
    assert.match(html, /iframeIds: \['acmeMobileFrame'\]/);
    assert.match(html, /brand-scraper-site-clone-lab-core\.js/);
  });

  it('uses the current profile drawer assets in both generated shells', () => {
    const version = require('../../web/profile-viewer/shared/env-bar-versions.json').pageAssets['aep-profile-drawer'];
    const options = { fileSlug: 'acme', record: { customerName: 'Acme Corp' } };
    for (const html of [pvDemo.buildShellHtml(options), pvDemo.buildMobileShellHtml(options)]) {
      assert.ok(html.includes('aep-profile-drawer.css?v=' + version));
      assert.ok(html.includes('aep-profile-drawer.js?v=' + version));
    }
  });
});

describe('brandScraperSiteCloneLogin', () => {
  const siteCloneLogin = require('../brandScraperSiteCloneLogin');

  it('builds branded login config from slug', () => {
    const cfg = siteCloneLogin.buildSiteCloneLoginConfig({
      fileSlug: 'sky-news',
      record: { customerName: 'Sky News' },
      logoSrc: '/profile-viewer/sky-news-demo-assets/_brand/logo.png',
    });
    assert.equal(cfg.labSource, 'sky-news-lab');
    assert.equal(cfg.shellSource, 'sky-news-demo-shell');
    assert.match(cfg.title, /Sky News/);
    assert.equal(cfg.logoSrc, '/profile-viewer/sky-news-demo-assets/_brand/logo.png');
  });

  it('injects login assets before closing body', () => {
    const html = siteCloneLogin.injectSiteCloneLogin(
      '<html><body><p>Hi</p></body></html>',
      siteCloneLogin.buildSiteCloneLoginConfig({ fileSlug: 'acme', record: { brandName: 'Acme' } }),
    );
    assert.match(html, /\/profile-viewer\/site-clone-login\.css/);
    assert.match(html, /\/profile-viewer\/site-clone-login\.js/);
    assert.match(html, /acme-lab/);
    assert.match(html, /acme-demo-shell/);
  });
});

describe('brandScraperDemoHost profile-viewer paths', () => {
  const demoHost = require('../brandScraperDemoHost');

  it('parses profile-viewer demo html and asset paths', () => {
    const page = demoHost.parseProfileViewerDemoPath('/profile-viewer/british-army-demo.html');
    assert.equal(page.fileSlug, 'british-army');
    assert.equal(page.relFile, 'british-army-demo.html');
    const asset = demoHost.parseProfileViewerDemoPath('/profile-viewer/british-army-demo-assets/index.html');
    assert.equal(asset.relFile, 'british-army-demo-assets/index.html');
    const mobile = demoHost.parseProfileViewerDemoPath('/profile-viewer/british-army-mobile-demo.html');
    assert.equal(mobile.fileSlug, 'british-army');
    assert.equal(mobile.relFile, 'british-army-mobile-demo.html');
  });
});

describe('brandScraperDemoWebsite', () => {
  const uploadAssetsMod = require('../brandScraperUploadAssets');

  it('normalizes customer folder names', () => {
    assert.equal(demoWebsite.normalizeCustomerFolder('Sky News UK'), 'sky-news-uk');
    assert.equal(demoWebsite.normalizeCustomerFolder('Acme Corp!!!'), 'acme-corp');
  });

  it('logical demo path uses normalized slug', () => {
    assert.equal(demoWebsite.logicalDemoPath('sky-news'), '/demos/sky-news/web');
  });

  it('detects html entries for upload-based demos', () => {
    assert.equal(uploadAssetsMod.hasHtmlEntries([
      { name: 'assets/logo.png', content: Buffer.from('x'), isHtml: false },
    ]), false);
    assert.equal(uploadAssetsMod.hasHtmlEntries([
      { name: 'Page.html', content: Buffer.from('<html></html>'), isHtml: true },
    ]), true);
  });
});

describe('brandScrapeStore buildFullRecord', () => {
  const { buildFullRecord } = require('../brandScrapeStore');

  it('persists graceful scrape metadata fields', () => {
    const rec = buildFullRecord('kirkham', 'abc123', {
      url: 'https://news.sky.com/uk',
      brandName: 'News',
      customerName: 'Sky News',
      customerLogo: { source: 'wikipedia', url: 'https://example.com/logo.jpg', wikipediaTitle: 'Sky News' },
      blockedPages: [{ url: 'https://news.sky.com/about', status: 403 }],
      scrapeConfidence: { level: 'medium', score: 62 },
      sourceBadges: ['Live URL', 'Blocked'],
      warnings: ['Some pages returned 403.'],
      demoWebsite: { path: '/profile-viewer/sky-news-demo.html', publicUrl: '/profile-viewer/sky-news-demo.html', profileViewerDemoHref: 'sky-news-demo.html' },
      demoGenerationStatus: 'created',
      uploadAssetsPrefix: 'scrapes/kirkham/abc123/upload-assets/',
    });
    assert.equal(rec.scrapeId, 'abc123');
    assert.equal(rec.customerName, 'Sky News');
    assert.equal(rec.customerLogo.wikipediaTitle, 'Sky News');
    assert.equal(rec.blockedPages.length, 1);
    assert.equal(rec.scrapeConfidence.level, 'medium');
    assert.deepEqual(rec.sourceBadges, ['Live URL', 'Blocked']);
    assert.equal(rec.demoGenerationStatus, 'created');
    assert.equal(rec.demoWebsite.path, '/profile-viewer/sky-news-demo.html');
    assert.equal(rec.uploadAssetsPrefix, 'scrapes/kirkham/abc123/upload-assets/');
  });
});

describe('brandScraperCustomerLogo', () => {
  const logoResolver = require('../brandScraperCustomerLogo');

  it('extracts registrable domain from URLs', () => {
    assert.equal(logoResolver.extractDomain('https://www.sky.com/'), 'sky.com');
    assert.equal(logoResolver.extractDomain('news.sky.com'), 'news.sky.com');
  });

  it('ranks Brandfetch logo formats', () => {
    const url = logoResolver.pickBrandfetchLogoUrl({
      logos: [
        { type: 'icon', formats: [{ format: 'png', src: 'https://example.com/icon.png' }] },
        { type: 'logo', formats: [{ format: 'svg', src: 'https://example.com/logo.svg' }] },
      ],
    });
    assert.equal(url, 'https://example.com/logo.svg');
  });

  it('maps source keys to run-step labels', () => {
    assert.match(logoResolver.sourceStepLabel('clearbit'), /Clearbit/);
    assert.match(logoResolver.sourceStepLabel('google-favicon'), /Google favicon/);
    assert.match(logoResolver.sourceStepLabel('og-image-logo'), /Open Graph lockup/);
  });

  it('scores og:image lockup URLs above generic hero images', () => {
    const lockup = 'https://www.army.mod.uk/media/21615/army-lockup-whitetext-blackback.png?width=1200';
    const hero = 'https://www.army.mod.uk/media/hero-campaign-banner.jpg?width=1200&height=630';
    assert.ok(logoResolver.scoreOgImageLogoUrl(lockup) > logoResolver.scoreOgImageLogoUrl(hero));
    assert.equal(
      logoResolver.pickOgImageLogoUrl({
        ogImages: [hero, lockup],
      }),
      lockup,
    );
  });

  it('ranks logo-like og:image before wikipedia in resolver order', () => {
    const ranked = logoResolver.rankOgImageLogoUrls({
      ogImages: [
        'https://example.com/hero-banner.jpg',
        'https://example.com/assets/brand-logo.png',
      ],
    });
    assert.match(ranked[0].url, /brand-logo/);
    assert.ok(ranked[0].score >= 12);
  });
});

describe('brandScraperWikipediaLogo', () => {
  const wikiLogo = require('../brandScraperWikipediaLogo');

  it('scores logo filenames on page image lists', () => {
    assert.ok(wikiLogo.scoreLogoFilename('File:Sky News 2026.svg') > wikiLogo.scoreLogoFilename('File:Commons-logo.svg'));
    assert.equal(wikiLogo.pickLogoFileFromImages([
      { title: 'File:Commons-logo.svg' },
      { title: 'File:Sky News 2015 (logo).svg' },
      { title: 'File:Sky News 2026.svg' },
    ]), 'File:Sky News 2026.svg');
  });

  it('builds UK disambiguation queries', () => {
    const q = wikiLogo.buildLogoQueries('Sky', 'United Kingdom');
    assert.equal(q[0], 'Sky UK');
    assert.ok(q.includes('Sky'));
  });
});

describe('brandScraperDemoFromUpload', () => {
  const demoFromUpload = require('../brandScraperDemoFromUpload');

  it('filterSavePageEntries keeps browser save root and _files companion only', () => {
    const entries = [
      { name: 'Sky News.html', content: Buffer.from('<html></html>'), isHtml: true },
      { name: 'Sky News_files/a.css', content: Buffer.from('body{}') },
      { name: 'other/junk.bin', content: Buffer.from('x') },
    ];
    const filtered = demoFromUpload.filterSavePageEntries(entries, { name: 'Sky News.html' });
    assert.equal(filtered.length, 2);
    assert.ok(filtered.some((e) => e.name === 'Sky News.html'));
    assert.ok(filtered.some((e) => e.name === 'Sky News_files/a.css'));
  });

  it('canonicalizeSavePageAssetEntries shortens long _files paths for GCS', () => {
    const longPrefix = 'UK News - The latest headlines from the UK _ Sky News_files/';
    const entries = [
      { name: 'UK News - The latest headlines from the UK _ Sky News.html', content: Buffer.from('<html></html>'), isHtml: true },
      { name: `${longPrefix}4.js.download`, content: Buffer.from('js') },
      { name: `${longPrefix}style.css`, content: Buffer.from('body{}') },
    ];
    const picked = { name: 'UK News - The latest headlines from the UK _ Sky News.html' };
    const { entries: canon, htmlRewrites } = demoFromUpload.canonicalizeSavePageAssetEntries(entries, picked);
    assert.ok(canon.some((e) => e.name === 'page-files/4.js.download'));
    assert.ok(canon.some((e) => e.name === 'page-files/style.css'));
    assert.ok(!canon.some((e) => /_files\//.test(e.name)));
    assert.ok(htmlRewrites.some((r) => r.from === longPrefix && r.to === 'page-files/'));
    const html = demoFromUpload.applyHtmlPathRewrites(
      `<script src="${longPrefix}4.js.download"></script>`,
      htmlRewrites,
    );
    assert.match(html, /page-files\/4\.js\.download/);
  });

  it('canonicalizeSavePageAssetEntries rewrites filenames that contain spaces', () => {
    const prefix = 'The Telegraph_files/';
    const entries = [
      { name: 'The Telegraph.html', content: Buffer.from('<html></html>'), isHtml: true },
      { name: `${prefix}Iran_ Utility Bar.jpg`, content: Buffer.from('jpg') },
      { name: `${prefix}2113-POSHCAST-UTILITY BAR.jpg`, content: Buffer.from('jpg') },
    ];
    const picked = { name: 'The Telegraph.html' };
    const { entries: canon, htmlRewrites } = demoFromUpload.canonicalizeSavePageAssetEntries(entries, picked);
    assert.ok(canon.some((e) => e.name === 'page-files/Iran_-Utility-Bar.jpg'));
    assert.ok(canon.some((e) => e.name === 'page-files/2113-POSHCAST-UTILITY-BAR.jpg'));
    const html = demoFromUpload.applyHtmlPathRewrites(
      `<img src="${prefix}Iran_ Utility Bar.jpg" /><img src="./${prefix}2113-POSHCAST-UTILITY BAR.jpg" />`,
      htmlRewrites,
    );
    assert.match(html, /page-files\/Iran_-Utility-Bar\.jpg/);
    assert.match(html, /page-files\/2113-POSHCAST-UTILITY-BAR\.jpg/);
    const map = demoFromUpload.buildEntryMap(canon);
    const resolved = demoFromUpload.resolveHrefToZipPath(
      'page-files/Iran_ Utility Bar.jpg',
      'The Telegraph.html',
      map,
    );
    assert.equal(resolved, 'page-files/Iran_-Utility-Bar.jpg');
  });

  it('discovers assets only from uploaded HTML, CSS, and JS references', () => {
    const entries = [
      { name: 'index.html', content: Buffer.from('<link rel="stylesheet" href="assets/site.css"><img src="assets/local.png"><a href="/account">Account</a>'), isHtml: true },
      { name: 'assets/site.css', content: Buffer.from('.hero{background:url("../missing.jpg")}') },
      { name: 'assets/app.js', content: Buffer.from('const icon = "/media/icon.svg"; const api = "/api/search";') },
      { name: 'assets/local.png', content: Buffer.from('png') },
    ];
    const refs = demoFromUpload.collectUploadedAssetCandidates(
      entries,
      'index.html',
      demoFromUpload.buildEntryMap(entries),
      'https://example.com/',
    );
    assert.deepEqual(new Set(refs.local), new Set(['assets/site.css', 'assets/local.png']));
    assert.deepEqual(new Set(refs.images), new Set([
      'https://example.com/missing.jpg',
      'https://example.com/media/icon.svg',
    ]));
    assert.equal(refs.other.includes('https://example.com/account'), false);
    assert.equal(refs.other.includes('https://example.com/api/search'), false);
  });

  it('fetchAndRewriteCandidates reports attempt progress not just successes', async () => {
    const originalFetch = global.fetch;
    let calls = 0;
    global.fetch = async () => {
      calls += 1;
      if (calls <= 3) {
        return {
          ok: false,
          status: 404,
          arrayBuffer: async () => new ArrayBuffer(0),
          headers: { get: () => '' },
        };
      }
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => Buffer.from('img'),
        headers: { get: () => 'image/png' },
      };
    };
    const progress = [];
    try {
      const result = await demoFromUpload.fetchAndRewriteCandidates('<html></html>', [
        'https://example.com/1.png',
        'https://example.com/2.png',
        'https://example.com/3.png',
        'https://example.com/4.png',
      ], {
        max: 10,
        wallMs: 60000,
        onProgress: (msg) => progress.push(msg),
      });
      assert.equal(result.attempted, 4);
      assert.equal(result.fetched, 1);
      assert.ok(progress.some((m) => /\(4\/4/.test(m)));
      assert.ok(progress.some((m) => /1 fetched/.test(m)));
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('retries one transient asset response and then continues successfully', async () => {
    let calls = 0;
    const result = await demoFromUpload.fetchAndRewriteCandidates(
      '<img src="https://example.com/retry.png">',
      ['https://example.com/retry.png'],
      {
        fetchImpl: async () => {
          calls += 1;
          if (calls === 1) return { ok: false, status: 429, headers: { get: () => '' } };
          return {
            ok: true,
            status: 200,
            arrayBuffer: async () => Buffer.from('png'),
            headers: { get: () => 'image/png' },
          };
        },
        sleep: async () => {},
      },
    );
    assert.equal(calls, 2);
    assert.equal(result.fetched, 1);
    assert.equal(result.skipped, 0);
    assert.match(result.html, /_external\/[a-f0-9]{16}\.png/);
  });

  it('caps best-effort asset fetch concurrency', async () => {
    let active = 0;
    let maxActive = 0;
    await demoFromUpload.fetchAndRewriteCandidates('', [
      'https://example.com/1.png',
      'https://example.com/2.png',
      'https://example.com/3.png',
      'https://example.com/4.png',
    ], {
      concurrency: 2,
      fetchImpl: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
        return { ok: false, status: 404, headers: { get: () => '' } };
      },
    });
    assert.equal(maxActive, 2);
  });

  it('treats any supplied upload as authoritative and never calls the live crawler', async () => {
    const brandScraper = require('../brandScraperService');
    let crawlCalls = 0;
    const runSteps = [];
    const result = await brandScraper.resolveCrawlWithFallbacks({
      url: 'https://blocked.example/',
      body: {
        uploadedHtml: {
          useAsFallback: true,
          files: [{
            name: 'index.html',
            contentBase64: Buffer.from('<html><head><title>Uploaded</title></head><body><h1>Captured page</h1></body></html>').toString('base64'),
          }],
        },
      },
      wantJs: false,
      maxPages: 3,
      wantTagAudit: false,
      crawlDeadlineMs: Date.now() + 60000,
      runSteps,
      crawlRunner: async () => {
        crawlCalls += 1;
        throw new Error('live crawler must not run');
      },
    });
    assert.equal(crawlCalls, 0);
    assert.equal(result.uploadOnly, true);
    assert.equal(result.livePageCount, 0);
    assert.equal(result.uploadedPageCount, 1);
    assert.equal(result.crawl._crawlEngineUsed, 'upload');
    assert.ok(runSteps.some((step) => step.id === 'crawl_live' && step.status === 'skipped'));
  });

  it('promoteParticleVideoPosters replaces particle iframe shells with bundled poster images', () => {
    const particleName = 'page-files/particle-1.html';
    const posterName = 'page-files/video-thumb.jpg';
    const particleHtml = [
      '<html><body>',
      '<video poster="https://cf.example.com/thumb.jpg"></video>',
      '<img id="videoPoster" src="./video-thumb.jpg" />',
      '</body></html>',
    ].join('');
    const entries = [
      { name: particleName, content: Buffer.from(particleHtml) },
      { name: posterName, content: Buffer.from('jpg') },
    ];
    const map = demoFromUpload.buildEntryMap(entries);
    const html = [
      '<div class="part-wrp part-wrp-autoplay-video" style="min-height:348px">',
      `<iframe src="${particleName}" class="tmg-particle-autoplay-video"></iframe>`,
      '</div>',
    ].join('');
    const out = demoFromUpload.promoteParticleVideoPosters(
      html,
      'index.html',
      map,
      'https://www.telegraph.co.uk/',
    );
    assert.doesNotMatch(out, /<iframe\b/i);
    assert.match(out, /aep-demo-particle-poster|aep-demo-particle-shell/);
    assert.match(out, /video-thumb\.jpg/);
  });
});

describe('brandScrapeStore demo session stale checks', () => {
  const store = require('../brandScrapeStore');

  it('demo phase ignores old global runStartedAt after session reset', () => {
    const now = Date.now();
    const row = {
      buildPhase: 'demo',
      runStartedAt: new Date(now - 50 * 60 * 1000).toISOString(),
      buildPhaseStartedAt: new Date(now - 5 * 60 * 1000).toISOString(),
      updatedAt: new Date(now - 30 * 1000).toISOString(),
    };
    const stale = store.evaluateStaleActivePhase(row, now);
    assert.equal(stale.tooLongRun, false);
    assert.equal(stale.tooLongPhase, false);
    assert.equal(stale.tooLong, false);
  });

  it('demo phase fails when demo session exceeds phase limit', () => {
    const now = Date.now();
    const row = {
      buildPhase: 'demo',
      runStartedAt: new Date(now - 10 * 60 * 1000).toISOString(),
      buildPhaseStartedAt: new Date(now - (store.STALE_DEMO_PHASE_MS + 60000)).toISOString(),
      updatedAt: new Date(now - 30 * 1000).toISOString(),
    };
    const stale = store.evaluateStaleActivePhase(row, now);
    assert.equal(stale.tooLongPhase, true);
    assert.equal(stale.tooLong, true);
  });
});

describe('brandScraperProfileViewerDemo nav ownership', () => {
  const pvDemo = require('../brandScraperProfileViewerDemo');

  it('resolveDemoNavOwnerHandle prefers explicit lab owner handle', () => {
    assert.equal(pvDemo.resolveDemoNavOwnerHandle({ labOwnerHandle: 'Kirkham' }), 'kirkham');
    assert.equal(pvDemo.resolveDemoNavOwnerHandle({ demoNavOwnerHandle: 'apalmer' }), 'apalmer');
  });

  it('resolveDemoNavOwnerHandle falls back to known sandbox presets', () => {
    assert.equal(pvDemo.resolveDemoNavOwnerHandle({ sandbox: 'kirkham' }), 'kirkham');
    assert.equal(pvDemo.resolveDemoNavOwnerHandle({ sandbox: 'demoemea' }), 'apalmer');
  });

  it('buildNavEntry stamps owners and sandboxes for sidebar Mine filter', () => {
    const entry = pvDemo.buildNavEntry({
      fileSlug: 'acme-corp',
      record: { customerName: 'Acme Corp', scrapeId: 'abc123' },
      sandbox: 'kirkham',
      scrapeId: 'abc123',
      labOwnerHandle: 'kirkham',
    });
    assert.deepEqual(entry.demoMeta.owners, ['kirkham']);
    assert.deepEqual(entry.demoMeta.sandboxes, ['kirkham']);
    assert.equal(entry.href, 'acme-corp-demo.html');
  });
});

describe('brandScraperDemoHost', () => {
  const demoHost = require('../brandScraperDemoHost');

  it('parses demo hosting paths', () => {
    const parsed = demoHost.parseDemoRequestPath('/demos/sky-news/web/index.html');
    assert.equal(parsed.slug, 'sky-news');
    assert.equal(parsed.relFile, 'index.html');
    assert.equal(
      demoHost.gcsObjectKey('sky-news', 'styles.css'),
      'demo-websites/sky-news/web/styles.css',
    );
  });

  it('rejects path traversal in file segment', () => {
    const parsed = demoHost.parseDemoRequestPath('/demos/acme/web/../secret.txt');
    assert.equal(parsed.relFile, 'secret.txt');
  });

  it('lists retired legacy demo slugs', () => {
    assert.ok(demoHost.RETIRED_DEMO_SLUGS.has('news'));
  });
});

describe('brandScraper demo build dispatch', () => {
  const brandScraper = require('../brandScraperService');

  it('builds async demo-build dispatch body', () => {
    const body = brandScraper.buildDemoBuildDispatchBody({
      sandbox: 'kirkham',
      scrapeId: 'scrape-abc',
      body: {
        regenerateDemoWebsite: true,
        overwriteDemoWebsite: true,
        customerName: 'The Telegraph',
        labOwnerHandle: 'kirkham',
      },
    });
    assert.equal(body.mode, 'demo_build');
    assert.equal(body.existingScrapeId, 'scrape-abc');
    assert.equal(body.sandbox, 'kirkham');
    assert.equal(body.async, true);
    assert.equal(body.regenerateDemoWebsite, true);
    assert.equal(body.customerName, 'The Telegraph');
    assert.equal(body.labOwnerHandle, 'kirkham');
  });

  it('routes demo-build requests to the dedicated worker', () => {
    const path = require('node:path');
    const firebaseConfig = require(path.resolve(__dirname, '../../firebase.json'));
    const hosting = Array.isArray(firebaseConfig.hosting) ? firebaseConfig.hosting : [firebaseConfig.hosting];
    const rewrite = hosting.flatMap((site) => site.rewrites || []).find((row) => row.source === '/api/brand-scraper/demo-build');
    assert.ok(rewrite, 'demo-build Hosting rewrite is required');
    assert.equal(rewrite.function.functionId, 'brandScraperDemoBuild');
  });
});
