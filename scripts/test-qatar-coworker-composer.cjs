const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const demoUrl = pathToFileURL(path.resolve(
  __dirname, '../web/profile-viewer/qatar-loyalty-concept/qatar-airways-coworker.html'
)).href;

async function main() {
  const browser = await chromium.launch();
  const errors = [];
  async function open(options) {
    const page = await browser.newPage(options);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(demoUrl);
    return page;
  }
  try {
    const page = await open({ viewport: { width: 1440, height: 900 } });
    await page.evaluate(() => {
      const preview = document.createElement('div');
      preview.id = 'test-campaign-preview';
      preview.innerHTML = pageContent(true, true);
      document.body.append(preview);
      mountPagePreviews(preview);
      const emails = document.createElement('div');
      emails.id = 'test-campaign-emails';
      emails.innerHTML = emailContent(false, 'en') + emailContent(true, 'de');
      document.body.append(emails);
    });
    const cards = page.frameLocator('#test-campaign-preview iframe').locator('.travel-card img');
    assert.equal(await cards.count(), 2, 'Both campaign travel cards have images');
    for (const image of await cards.all()) {
      await image.evaluate(image => image.decode());
      assert(await image.evaluate(image => image.naturalWidth > 0), 'Campaign card image loads');
    }
    const emailImages = page.locator('#test-campaign-emails .qa-email-feature img');
    assert.equal(await emailImages.count(), 2, 'Both email locales have a travel feature image');
    for (const image of await emailImages.all()) {
      await image.evaluate(image => image.decode());
      assert(await image.evaluate(image => image.naturalWidth > 0), 'Email feature image loads');
    }
    assert.equal(await emailImages.nth(1).getAttribute('alt'), await page.evaluate(() => emailLocales.de.circuitAlt));
    await page.evaluate(() => {
      document.querySelector('#test-campaign-preview').remove();
      document.querySelector('#test-campaign-emails').remove();
    });
    await page.evaluate(() => advance(true));
    await page.waitForFunction(() => $('next-prompt').textContent === scenes[0].prompt);
    await page.waitForTimeout(1200);
    assert.equal(await page.evaluate(() => state.stage), 'typing');
    await page.locator('.composer-tools').click();
    assert.equal(await page.evaluate(() => state.stage), 'typing');
    await page.locator('#next-button').click();
    await page.waitForFunction(() => state.index === 0 && !state.busy);
    await page.evaluate(() => { window.previousExchange = $('thread').firstElementChild.nextElementSibling; });

    await page.evaluate(() => advance(true));
    await page.waitForFunction(() => $('next-prompt').textContent === scenes[1].prompt);
    await page.waitForTimeout(1200);
    assert.equal(await page.evaluate(() => state.stage), 'typing', 'Later prompts must not auto-send');
    await page.locator('.composer-tools').click();
    assert.equal(await page.evaluate(() => state.stage), 'typing', 'Canvas clicks must not send');
    const from = await page.locator('.composer').boundingBox();
    const firstFrame = await page.evaluate(() => {
      $('next-button').click();
      composerAnimation.pause();
      composerAnimation.currentTime = 0;
      const rect = document.querySelector('.composer').getBoundingClientRect();
      composerAnimation.play();
      return { y: rect.y, height: rect.height };
    });
    assert(Math.abs(firstFrame.y - from.y) < 1, `First return frame must not jump (${firstFrame.y} vs ${from.y})`);
    assert(Math.abs(firstFrame.height - from.height) < 1, 'First return frame must keep the centred height');
    assert.equal(await page.evaluate(() => state.stage), 'returning');
    await page.waitForTimeout(180);
    const middle = await page.locator('.composer').boundingBox();
    assert(middle.y > from.y, 'The return must move toward the bottom dock');
    assert(middle.height <= from.height + 1, 'Return height must not expand');
    await page.waitForFunction(() => state.stage === 'thinking');
    assert.equal(await page.locator('#next-button').isEnabled(), true);
    const dock = await page.locator('.composer').boundingBox();
    assert(dock.y > middle.y, 'The return must continue smoothly to the dock');
    await page.waitForTimeout(650);
    const pending = await page.locator('.exchange:last-child').boundingBox();
    await page.waitForFunction(() => state.index === 1 && !state.busy);
    const completed = await page.locator('.exchange:last-child').boundingBox();
    assert(Math.abs(completed.y - pending.y) < 2, 'The response must not jump the conversation');
    assert.equal(await page.evaluate(() =>
      window.previousExchange === $('thread').firstElementChild.nextElementSibling
    ), true, 'Earlier exchanges must not be rebuilt');
    assert.equal(await page.locator('.exchange').count(), 2);

    await page.evaluate(() => advance(true));
    await page.waitForTimeout(300);
    await page.locator('#next-button').click();
    await page.waitForFunction(() => state.stage === 'thinking');
    assert.equal(await page.locator('.exchange:last-child .user').textContent(),
      await page.evaluate(() => scenes[2].prompt), 'Sending early must submit the complete prompt');
    await page.evaluate(() => finish());
    await page.evaluate(() => advance(true));
    await page.waitForTimeout(300);
    await page.locator('#next-button').click();
    await page.evaluate(() => restart());
    await page.waitForTimeout(1600);
    assert.deepEqual(await page.evaluate(() => ({
      index: state.index, pending: state.pending, stage: state.stage,
      returning: document.querySelectorAll('.is-returning').length,
      exchanges: document.querySelectorAll('.exchange').length
    })), { index: -1, pending: null, stage: null, returning: 0, exchanges: 0 });

    await page.evaluate(() => advance(true));
    await page.waitForTimeout(300);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => state.index === 0 && !state.busy);
    assert.equal(await page.locator('.exchange').count(), 1);
    await page.close();

    for (const width of [1440, 390]) {
      const reduced = await open({
        viewport: { width, height: 900 }, reducedMotion: 'reduce'
      });
      const count = await reduced.evaluate(() => scenes.length);
      for (let index = 0; index < count; index++) {
        await reduced.evaluate(index => {
          jump(scenes[index].phase);
          state.index = index - 1;
          render();
          advance(false);
        }, index);
        assert.deepEqual(await reduced.evaluate(() => ({
          stage: state.stage, timer: state.timer,
          complete: $('next-prompt').textContent === scenes[state.pending].prompt,
          overflow: $('next-prompt').scrollHeight > $('next-prompt').clientHeight + 1
        })), { stage: 'typing', timer: null, complete: true, overflow: false });
        await reduced.locator('#next-button').click();
        await reduced.waitForFunction(() => state.stage === 'thinking');
        await reduced.evaluate(() => finish());
        assert.equal(await reduced.evaluate(() => state.index), index);
      }
      await reduced.close();
    }
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const notes = await open({ viewport });
      assert.equal(await notes.locator('#value-toggle').textContent(), '', 'The presenter switch has no visible label');
      assert.equal(await notes.getByRole('switch', { name: 'Show presenter notes' }).count(), 1);
      assert.equal(await notes.evaluate(() => scenes.filter(s => valueNotes[s.title]).length),
        Object.keys(await notes.evaluate(() => valueNotes)).length, 'Every value note must match a scene title');
      assert.equal(await notes.evaluate(() => $('value-note').hidden), true, 'No value note on home');
      await notes.evaluate(() => advance(true));
      await notes.waitForFunction(() => $('next-prompt').textContent === scenes[0].prompt);
      assert.equal(await notes.evaluate(() => $('value-note').hidden), true, 'Hidden while typing');
      await notes.locator('#next-button').click();
      await notes.waitForFunction(() => state.stage === 'thinking');
      assert.equal(await notes.evaluate(() => $('value-note').hidden), true, 'Hidden while thinking');
      await notes.waitForFunction(() => state.index === 0 && !state.busy);
      assert.equal(await notes.locator('#vn-eyebrow').textContent(), await notes.evaluate(() => phases[scenes[0].phase][0]));
      assert.equal(await notes.evaluate(() => $('vn-value').textContent), await notes.evaluate(() => valueNotes[scenes[0].title][0]));
      await notes.locator('#value-note .vn-value').click();
      assert.deepEqual(await notes.evaluate(() => [state.index, state.busy]), [0, false], 'Note clicks must not advance');
      await notes.locator('#value-note .vn-close').click();
      assert.equal(await notes.evaluate(() => $('value-note').classList.contains('collapsed')), true);
      await notes.locator('#value-note .vn-pill').click();
      assert.equal(await notes.evaluate(() => $('value-note').classList.contains('collapsed')), false);
      await notes.locator('#value-toggle').click();
      assert.deepEqual(await notes.evaluate(() => [$('value-note').hidden, state.index, state.busy,
        $('value-toggle').getAttribute('aria-checked')]), [true, 0, false, 'false'], 'Toggle hides without advancing');
      await notes.reload();
      await notes.evaluate(() => jump(7));
      assert.equal(await notes.evaluate(() => $('value-note').hidden), true, 'Off state persists');
      await notes.keyboard.press('v');
      assert.equal(await notes.evaluate(() => $('vn-value').textContent), await notes.evaluate(() => valueNotes[scenes[state.index].title][0]), 'V re-enables the landed scene note');
      const box = await notes.evaluate(() => { const r = $('value-note').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0; });
      assert.equal(box, true, 'Value note stays inside the viewport');
      await notes.evaluate(() => { state.index = scenes.findIndex(s => !valueNotes[s.title]); render(); });
      assert.equal(await notes.evaluate(() => $('value-note').hidden), true, 'Unannotated scenes show no note');
      await notes.evaluate(() => localStorage.removeItem('qrCoworkerValueNotes'));
      await notes.close();
    }
    assert.deepEqual(errors, [], 'The walkthrough must not emit browser errors');
    console.log('Qatar composer: manual send, full prompts, smooth return, stable responses, cancellation, reduced motion and value notes passed.');
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
