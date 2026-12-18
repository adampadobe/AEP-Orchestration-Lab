const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../web');

async function main() {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_EXECUTABLE_PATH ? { executablePath: process.env.CHROME_EXECUTABLE_PATH } : {}),
  });
  try {
    for (const changePct of [0.75, -0.75, 0, 1.25]) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/aep-access-onboarding.js')) {
          return route.fulfill({ contentType: 'application/javascript', body: 'window.AepAccessOnboarding={init:function(){}};' });
        }
        if (url.pathname.endsWith('/aep-lab-sandbox-sync.js')) {
          return route.fulfill({ contentType: 'application/javascript', body: 'window.AepLabSandboxSync={whenReady:Promise.resolve(),getAuthHeaders:function(){return Promise.resolve({});}};' });
        }
        if (url.pathname === '/api/lab/adobe-stock') {
          return route.fulfill({ json: { ok: true, price: 425.5, changePct } });
        }
        if (url.pathname === '/api/brand-scraper/scrapes') {
          return route.fulfill({ json: { items: [{ brandName: 'Example Brand', baseUrl: 'https://example.com', updatedAt: '2026-11-22T12:00:00Z' }] } });
        }
        if (url.hostname !== 'aep.test') return route.abort();
        if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: {} });
        const file = path.resolve(root, '.' + url.pathname);
        if (!file.startsWith(root + path.sep)) return route.abort();
        try {
          const ext = path.extname(file);
          const type = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.json': 'application/json' }[ext];
          return route.fulfill({ contentType: type, body: await fs.readFile(file) });
        } catch (error) {
          if (error.code === 'ENOENT') return route.fulfill({ status: 404, body: '' });
          throw error;
        }
      });
      await page.goto('http://aep.test/profile-viewer/home-new.html');
      await page.evaluate(() => {
        const template = document.getElementById('aepDeferredDashboardShell');
        document.getElementById('aepDashboardMount').replaceWith(template.content.cloneNode(true));
        template.remove();
        window.dispatchEvent(new Event('aep-deferred-dashboard-mounted'));
      });
      await page.waitForFunction(() => document.getElementById('homeGreetingStock').innerText.includes('%'));
      const stock = await page.locator('#homeGreetingStock').innerText();
      assert.match(stock, new RegExp(Math.abs(changePct).toFixed(2).replace('.', '\\.') + '%'));
      const foot = page.locator('#homeReleaseFootNote');
      await foot.waitFor();
      await page.waitForFunction(() => document.getElementById('homeReleaseFootNote').textContent.includes('highlights'));
      const count = (await foot.innerText()).match(/^Showing (\d+) of (\d+) highlights/);
      assert.ok(count && Number(count[1]) <= Number(count[2]), 'highlight count is internally consistent');
      const actions = page.locator('.home-release-panel__actions');
      const bounds = await actions.boundingBox();
      assert.ok(bounds.x + bounds.width <= 1280, 'release actions fit the viewport');
      const scrapeTitle = page.locator('.home-lab-compact-item__title');
      const scrapeUrl = page.locator('.home-lab-compact-item__url');
      await scrapeUrl.waitFor();
      const titleBounds = await scrapeTitle.boundingBox();
      const urlBounds = await scrapeUrl.boundingBox();
      assert.ok(urlBounds.y >= titleBounds.y + titleBounds.height, 'scrape details stack below the brand name');
      if (changePct === 0.75) {
        const paths = page.locator('.home-paths');
        const visibleSandboxPaths = paths.locator('[data-home-sandbox-path]:visible');
        assert.equal(await visibleSandboxPaths.count(), 0, 'sandbox paths require an explicit mode');
        assert.ok(await paths.getByText('Customer demo').isVisible());
        await page.evaluate(() => {
          window.AepAccessScope.setWorkspaceSlug('test-workspace');
          window.AepAccessScope.setAccessMode('sandbox');
        });
        assert.equal(await visibleSandboxPaths.count(), 3);
        assert.equal(await page.locator('#homePathsSandboxHint').isVisible(), false);
        for (const href of await paths.locator('a[href$=".html"]').evaluateAll(links => links.map(link => link.getAttribute('href')))) {
          await fs.access(path.join(root, 'profile-viewer', href));
        }
        const firstLink = paths.getByRole('link', { name: 'Generate profiles', exact: true });
        await firstLink.focus();
        await page.keyboard.press('Tab');
        assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Send events');
        assert.notEqual(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'none');

        page.on('dialog', dialog => dialog.accept());
        await page.locator('#aepAccessToggleWorkspace').click();
        assert.equal(await visibleSandboxPaths.count(), 0);
        assert.ok(await page.locator('#homePathsSandboxHint').isVisible());
        await page.locator('#aepAccessToggleSandbox').click();
        assert.equal(await visibleSandboxPaths.count(), 3);
        for (const theme of ['light', 'dark']) {
          await page.evaluate(theme => {
            if (theme === 'dark') document.documentElement.setAttribute('data-aep-theme', 'dark');
            else document.documentElement.removeAttribute('data-aep-theme');
          }, theme);
          const contrast = await firstLink.evaluate(link => {
            const rgb = value => value.match(/\d+/g).slice(0, 3).map(Number);
            const luminance = value => rgb(value).map(channel => {
              const v = channel / 255;
              return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
            }).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
            const foreground = luminance(getComputedStyle(link).color);
            const background = luminance(getComputedStyle(link.closest('.home-paths__card')).backgroundColor);
            return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
          });
          assert.ok(contrast >= 4.5, `workflow links meet text contrast in ${theme}: ${contrast}`);
          for (const width of [1280, 375]) {
            await page.setViewportSize({ width, height: 900 });
            const boxes = await paths.locator('.home-paths__card').evaluateAll(cards => cards.map(card => {
              const rect = card.getBoundingClientRect();
              return { left: rect.left, right: rect.right, scroll: card.scrollWidth, width: card.clientWidth };
            }));
            assert.ok(boxes.every(box => box.left >= 0 && box.right <= width && box.scroll <= box.width),
              `workflow cards fit ${theme} at ${width}px`);
          }
        }
        await page.evaluate(() => window.AepAccessScope.clearLabGateMode());
        assert.equal(await visibleSandboxPaths.count(), 0, 'clearing mode hides sandbox paths');
      }
      await page.close();
    }
    for (const theme of ['light', 'dark']) {
      for (const sidebar of ['light', 'dark']) {
        for (const palette of ['default', 'slate', 'ocean', 'ember', 'violet']) {
          const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
          await page.addInitScript(({ theme, sidebar, palette }) => {
            localStorage.setItem('aepTheme', theme);
            localStorage.setItem('aepHomeDashboardSidebarTheme', sidebar);
            localStorage.setItem('aepMenuPalette', palette);
          }, { theme, sidebar, palette });
          await page.route('**/*', async route => {
            const url = new URL(route.request().url());
            if (url.pathname.endsWith('/aep-access-onboarding.js')) {
              return route.fulfill({ contentType: 'application/javascript', body: 'window.AepAccessOnboarding={init:function(){}};' });
            }
            if (url.pathname.endsWith('/aep-lab-sandbox-sync.js')) {
              return route.fulfill({ contentType: 'application/javascript', body: 'window.AepLabSandboxSync={whenReady:Promise.resolve(),getAuthHeaders:function(){return Promise.resolve({});}};' });
            }
            if (url.hostname !== 'aep.test') return route.abort();
            if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: {} });
            const file = path.resolve(root, '.' + url.pathname);
            if (!file.startsWith(root + path.sep)) return route.abort();
            try {
              const type = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.json': 'application/json' }[path.extname(file)];
              return route.fulfill({ contentType: type, body: await fs.readFile(file) });
            } catch (error) {
              if (error.code === 'ENOENT') return route.fulfill({ status: 404, body: '' });
              throw error;
            }
          });
          await page.goto('http://aep.test/profile-viewer/home-new.html');
          await page.evaluate(() => {
            const template = document.getElementById('aepDeferredDashboardShell');
            document.getElementById('aepDashboardMount').replaceWith(template.content.cloneNode(true));
            template.remove();
            window.dispatchEvent(new Event('aep-deferred-dashboard-mounted'));
          });
          await page.locator('.dashboard-nav-item--active').waitFor();
          const result = await page.evaluate(() => {
            const links = [...document.querySelectorAll('link[rel="stylesheet"]')];
            const themeLink = links.find(link => new URL(link.href).pathname.endsWith('/aep-theme.css'));
            const paletteLink = links.find(link => new URL(link.href).pathname.endsWith('/aep-theme-palettes.css'));
            const snapshot = () => {
              const body = getComputedStyle(document.body);
              const active = getComputedStyle(document.querySelector('.dashboard-nav-item--active'));
              return [
                ...['--dash-sidebar', '--menu-bg', '--menu-fg', '--menu-fg-muted', '--menu-accent', '--menu-nav-active-bg', '--menu-nav-active-fg', '--menu-hover'].map(name => body.getPropertyValue(name).trim()),
                active.backgroundColor,
                active.color,
              ];
            };
            const last = links.at(-1) === themeLink;
            const actual = snapshot();
            paletteLink.before(themeLink);
            return { last, actual, previous: snapshot() };
          });
          assert.ok(result.last, 'aep-theme.css must be the final stylesheet');
          assert.deepEqual(result.actual, result.previous, `${theme}/${sidebar}/${palette} sidebar changed when theme moved last`);
          await page.close();
        }
      }
    }
    console.log('Home dashboard polish checks passed');
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
