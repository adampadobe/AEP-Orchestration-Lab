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
    const flow = page.locator('#modal-body .ajo-flow');
    await flow.waitFor({ state: 'visible' });
    assert.equal(await page.locator('#modal-body .ajo-configuration').count(), 0, 'No side-rail preview panel');
    assert.equal(await flow.locator('.journey-inline-content:not([hidden])').count(), 0, 'Canvas opens with every message collapsed');
    assert.ok(await flow.locator('.ajo-flow-wires path').count() >= 15, 'Connectors are drawn between activities');
    const baseWidth = await flow.evaluate(el => el.offsetWidth);

    const emailToggle = flow.locator('[data-node="email-b"] .journey-message-toggle');
    await emailToggle.click();
    assert.equal(await emailToggle.getAttribute('aria-expanded'), 'true');
    const emailPreview = flow.locator('[data-node="email-b"] .journey-inline-content');
    assert.equal(await emailPreview.isVisible(), true, 'Email preview expands inline on the canvas node');
    assert.match(await emailPreview.textContent(), /A new way to Tokyo/);
    assert.equal(await emailPreview.locator('img.msg-hero').evaluate(img => img.complete && img.naturalWidth > 0), true, 'Email hero image renders');
    assert.ok(await flow.evaluate(el => el.offsetWidth) > baseWidth, 'Canvas reflows around the expanded node');
    assert.ok(await page.locator('#modal-body .ajo-flow-window').evaluate(el => el.scrollLeft) > 0, 'Canvas recentres on the expanded node');

    const pushToggle = flow.locator('[data-node="push"] .journey-message-toggle');
    await pushToggle.click();
    assert.equal(await emailToggle.getAttribute('aria-expanded'), 'false', 'Opening push collapses the email');
    assert.equal(await emailPreview.isHidden(), true);
    const pushPreview = flow.locator('[data-node="push"] .journey-inline-content');
    assert.equal(await pushPreview.isVisible(), true, 'Push preview expands inline on the canvas node');
    assert.equal(await pushPreview.locator('.msg-push').count(), 1, 'Push node shows the lock-screen preview');

    await flow.locator('[data-node="email-a"] .journey-message-toggle').click();
    assert.match(await flow.locator('[data-node="email-a"] .journey-inline-content').textContent(), /Tokyo is calling/);
    await flow.locator('[data-node="email-a"] .journey-message-toggle').click();
    assert.equal(await flow.locator('.journey-inline-content:not([hidden])').count(), 0, 'Second click collapses the preview');
    assert.equal(await flow.evaluate(el => el.offsetWidth), baseWidth, 'Canvas returns to its base layout');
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
