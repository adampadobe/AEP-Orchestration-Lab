const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const demoUrl = pathToFileURL(path.resolve(
  __dirname, '../web/profile-viewer/gitex-airline-coworker/index.html'
)).href;

async function main() {
  const browser = await chromium.launch();
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(demoUrl);
    const note = page.locator('#value-note');
    assert.equal(await note.isHidden(), true, 'No value pill on the home screen');

    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => current === 0 && pending === null);
    await note.waitFor({ state: 'visible' });
    assert.match(await page.locator('#vn-pill-label').textContent(), /reachable audience/);
    assert.equal(await note.evaluate(el => el.classList.contains('collapsed')), true, 'Value pill starts collapsed');

    await page.locator('.vn-pill').click();
    assert.equal(await note.evaluate(el => el.classList.contains('collapsed')), false, 'Pill expands the so-what note');
    await page.locator('#vn-qr').click();
    assert.equal(await page.evaluate(() => current), 0, 'Clicking inside the note does not advance the demo');
    await page.keyboard.press('Escape');
    assert.equal(await note.evaluate(el => el.classList.contains('collapsed')), true, 'Escape collapses the note');

    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => current === 1 && pending === null);
    await page.locator('[data-action="campaign-draft"]').click();
    const preview = page.locator('#campaign-step-preview');
    assert.match(await preview.textContent(), /A new way to Tokyo/, 'Canvas opens on treatment B email preview');
    assert.equal(await preview.locator('img.msg-hero').evaluate(img => img.complete && img.naturalWidth > 0), true, 'Email hero image renders');
    await page.locator('[data-campaign-step="destination"]').click();
    assert.match(await preview.textContent(), /Tokyo is calling/);
    await page.locator('[data-campaign-step="app"]').click();
    assert.equal(await preview.locator('.msg-push').count(), 1, 'Push node shows the lock-screen preview');
    await page.locator('[data-campaign-step="audience"]').click();
    assert.equal((await preview.innerHTML()).trim(), '', 'Non-message nodes show no preview');
    await page.keyboard.press('Escape');

    await page.locator('#next-button').click();
    await page.waitForFunction(() => current === 2 && pending === null);
    assert.match(await page.locator('#vn-pill-label').textContent(), /what worked/);
    assert.equal(await page.locator('.next-step').count(), 1, 'Measure step shows a recommended next step');

    await page.locator('#value-toggle').click();
    assert.equal(await note.isHidden(), true, 'Header switch hides value pills');
    await page.locator('#value-toggle').click();
    assert.equal(await note.isHidden(), false);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => { document.activeElement.blur(); });
    await page.keyboard.press('r');
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => current === 0 && pending === null);
    assert.equal(await note.isVisible(), true, 'Value pill visible on mobile');

    assert.deepEqual(errors, [], 'No page errors');
    console.log('Gitex airline Coworker demo checks passed');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exit(1); });
