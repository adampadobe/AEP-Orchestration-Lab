const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../web/profile-viewer/qatar-loyalty-concept');
const key = 'qatarLoyaltyRecording.v1';
const logoUrl = 'https://aep-orchestration-lab.web.app/cdn/apalmer/logo/logo.png';

async function main() {
  const browser = await chromium.launch({ headless: true });
  let copied;
  const errors = [], external = [], logoRequests = [];
  const context = await browser.newContext({ viewport: { width: 1500, height: 1100 }, reducedMotion: 'reduce' });
  await context.route(/^https?:/, route => {
    if (route.request().url() === logoUrl) {
      logoRequests.push(logoUrl);
      return route.fulfill({ path: path.join(root, 'assets/qatar-aircraft.jpg'), contentType: 'image/jpeg' });
    }
    external.push(route.request().url());
    return route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const saved = () => page.evaluate(storageKey => JSON.parse(sessionStorage.getItem(storageKey)), key);
  const expectText = async (selector, text) => assert.ok((await page.locator(selector).innerText()).includes(text), selector + ' includes ' + text);
  const click = async selector => { await page.locator(selector).click(); };
  const rewards = () => click('nav:visible [data-page="rewards"]');
  const back = async () => {
    const channel = await page.locator('body').getAttribute('data-channel');
    await click(channel === 'mobile' ? '#back-detail' : '#close-dialog');
  };
  const assertMobileDetail = async () => {
    assert.equal(await page.locator('#phone-detail-view').isVisible(), true, 'Details are an in-phone screen');
    assert.equal(await page.locator('#phone-detail-view #dialog-body').count(), 1);
    assert.equal(await page.locator('#detail-dialog').evaluate(dialog => dialog.open), false, 'Mobile details do not open a page modal');
    assert.equal(await page.locator('.mobile-nav').isVisible(), true, 'App navigation remains visible');
    const contained = await page.evaluate(() => {
      const device = document.querySelector('.device').getBoundingClientRect();
      const viewport = document.querySelector('.customer-scroll').getBoundingClientRect();
      const screen = document.querySelector('#phone-detail-view').getBoundingClientRect();
      const top = document.querySelector('.phone-detail-nav').getBoundingClientRect();
      const view = document.querySelector('#phone-detail-view');
      return screen.left >= device.left && screen.right <= device.right &&
        top.top >= viewport.top && top.bottom <= viewport.bottom &&
        view.scrollWidth <= view.clientWidth + 1;
    });
    assert.equal(contained, true, 'The detail screen and its navigation fit within the phone');
  };
  const assertPhoneActionVisible = async selector => {
    const visible = await page.locator(selector).evaluate(button => {
      const viewport = document.querySelector('.customer-scroll').getBoundingClientRect();
      const action = button.getBoundingClientRect();
      return action.top >= viewport.top && action.bottom <= viewport.bottom;
    });
    assert.equal(visible, true, 'The primary action is visible inside the phone without scrolling');
  };
  const reset = async () => {
    if (await page.locator('body').evaluate(body => body.classList.contains('clean'))) await click('#clean-view');
    await click('#reset');
  };
  const challenge = async (id = 'extras') => {
    const index = ['extras', 'return', 'bundle'].indexOf(id);
    await click('#challenge-dots [data-index="' + index + '"]');
    await click('#challenge-track [data-challenge="' + id + '"]');
  };
  const join = async (id = 'extras') => {
    await challenge(id);
    await click('[data-join="' + id + '"]');
    await back();
  };
  const buy = async (id = 'seat', confirm = true) => {
    const alreadyPurchased = (await saved()).purchases.some(purchase => purchase.offerId === id);
    const index = ['seat', 'baggage', 'lounge'].indexOf(id);
    await click('#offer-dots [data-index="' + index + '"]');
    await click('#offer-track [data-offer="' + id + '"]');
    if (confirm && !alreadyPurchased) await click('[data-buy="' + id + '"]');
  };
  const screenshot = async name => {
    if (!process.env.QATAR_RECORDING_ARTIFACTS) return;
    await fs.mkdir(process.env.QATAR_RECORDING_ARTIFACTS, { recursive: true });
    await page.screenshot({ path: path.join(process.env.QATAR_RECORDING_ARTIFACTS, name + '.png'), fullPage: true });
  };
  try {
    await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
    await page.waitForSelector('.challenge-card', { state: 'attached' });
    await page.waitForFunction(() => document.getElementById('customer-logo').naturalWidth > 0);
    assert.equal(await page.locator('#customer-logo').getAttribute('src'), logoUrl);
    assert.equal(await page.locator('#customer-logo').getAttribute('alt'), 'Qatar Airways');
    assert.equal(await page.locator('#brand-fallback').isVisible(), false);
    assert.ok(logoRequests.length > 0, 'Shared customer logo is requested');
    assert.equal(await page.title(), 'Qatar Airways — A more rewarding journey | Simulation');
    assert.equal(await page.locator('#storage-warning').isVisible(), false);
    assert.equal(await page.locator('#asset-warning').isVisible(), false);
    assert.equal(await page.locator('.simulation-label').count(), 0, 'Simulation banner is removed');
    const openingCopy = await page.locator('body').innerText();
    assert.equal(openingCopy.includes('LOCAL RECORDING EXPERIENCE'), false);
    assert.equal(openingCopy.includes('No live enrolment, payment or Avios issuance.'), false);
    assert.equal(await page.locator('.mobile-nav [aria-current="page"]').textContent(), '⌂Home');
    await screenshot('mobile-home');
    await click('.rewards-invitation');
    await page.locator('#challenge-track [data-challenge="extras"]').evaluate(button => {
      button.addEventListener('click', () => {
        window.detailOriginScroll = document.getElementById('customer-scroll').scrollTop;
      }, { once: true });
    });
    await challenge();
    await assertMobileDetail();
    assert.equal(await page.locator('#rewards-view').isVisible(), false);
    assert.equal(await page.locator('#back-detail').getAttribute('aria-label'), 'Back to rewards');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'dialog-title', 'Detail title receives focus');
    await assertPhoneActionVisible('[data-join="extras"]');
    await expectText('#dialog-body', '1,000 bonus Avios');
    await screenshot('mobile-challenge-in-app');
    await back();
    assert.equal(await page.locator('#rewards-view').isVisible(), true);
    assert.equal(await page.evaluate(() => document.activeElement.matches('#challenge-track [data-challenge="extras"]')), true,
      'Back returns focus to the challenge');
    assert.ok(await page.evaluate(() => Math.abs(document.getElementById('customer-scroll').scrollTop - window.detailOriginScroll) <= 1),
      'Back restores the previous phone scroll position');
    assert.deepEqual((await saved()).joined, [], 'Browsing alone does not enrol');
    assert.deepEqual((await saved()).purchases, [], 'Browsing alone does not purchase');
    await join();
    assert.equal(await page.evaluate(() => document.activeElement.matches('#challenge-track [data-challenge="extras"]')), true,
      'Back restores focus after the joined card is re-rendered');
    await expectText('[data-card="extras"]', '£0 of £50');
    assert.deepEqual((await saved()).joined, ['extras']);
    await challenge();
    assert.equal(await page.locator('[data-join]').count(), 0, 'Joined challenge cannot be joined twice');
    await click('[data-action="extras"]');
    await buy('seat', false);
    await assertMobileDetail();
    await assertPhoneActionVisible('[data-buy="seat"]');
    assert.equal((await saved()).purchases.length, 0, 'Viewing an order is not a purchase');
    await click('[data-buy="seat"]');
    await assertMobileDetail();
    await expectText('#dialog-body', '1,000 bonus Avios pending (simulated)');
    assert.equal((await saved()).purchases.length, 1);
    assert.equal(await page.locator('[data-buy]').count(), 0, 'Receipt has no repeat-confirmation control');
    await click('[data-action="achievement"]');
    await expectText('#achievement', '1,000 bonus Avios pending (simulated)');
    await expectText('[data-card="extras"]', '£50 of £50');
    await expectText('.member-card', '12,450');
    await screenshot('mobile-completed');
    await buy('seat');
    await expectText('#dialog-body', 'DEMO-001');
    assert.equal((await saved()).purchases.length, 1, 'Reopening a purchased offer returns its receipt');
    await back();
    await click('button[data-channel="web"]');
    await expectText('#achievement', 'Challenge completed');
    await expectText('#pending-summary', '1,000 bonus Avios pending (simulated)');
    assert.equal((await saved()).purchases.length, 1, 'Channel switch never replays a purchase');
    await page.reload();
    await expectText('#achievement', 'Challenge completed');
    assert.equal(await page.locator('body').getAttribute('data-channel'), 'web');
    await screenshot('website-completed');

    await reset();
    const opening = await saved();
    assert.deepEqual(opening.joined, []);
    assert.deepEqual(opening.purchases, []);
    assert.equal(opening.page, 'home');
    assert.equal(opening.channel, 'mobile');
    assert.equal(opening.challengeIndex, 0);
    assert.equal(opening.offerIndex, 0);
    await rewards();
    await buy('baggage');
    await expectText('#dialog-body', 'did not contribute');
    await back();
    await join();
    await expectText('[data-card="extras"]', '£0 of £50');
    assert.deepEqual((await saved()).purchases[0].challengeIds, [], 'Pre-join purchase is never retroactively credited');
    await buy('lounge');
    await back();
    await expectText('[data-card="extras"]', '£0 of £50');
    assert.equal(await page.locator('#achievement').isVisible(), false);

    await reset(); await rewards();
    await join('extras'); await join('bundle'); await join('return');
    await buy('baggage'); await back();
    await expectText('[data-card="extras"]', '£30 of £50');
    await expectText('[data-card="bundle"]', '1 of 2 extras');
    await expectText('[data-card="return"]', '0 of 1 new booking');
    assert.equal(await page.locator('#achievement').isVisible(), false, 'Partial progress is not completion');
    await buy('seat'); await back();
    await expectText('[data-card="extras"]', '£80 of £50');
    assert.equal(await page.locator('[data-card="extras"] progress').getAttribute('value'), '50', 'Progress meter is capped');
    await expectText('[data-card="bundle"]', 'Completed');
    await expectText('[data-card="return"]', '0 of 1 new booking');
    await expectText('#pending-summary', '2,500 bonus Avios pending (simulated)');

    await reset(); await rewards();
    await page.locator('#challenge-carousel').focus();
    await page.keyboard.press('End');
    await page.locator('#challenge-count').filter({ hasText: '03 / 03' }).waitFor();
    assert.equal((await saved()).challengeIndex, 2);
    await page.keyboard.press('Home');
    await page.locator('#challenge-count').filter({ hasText: '01 / 03' }).waitFor();
    await page.keyboard.press('ArrowRight');
    await expectText('#challenge-count', '02 / 03');
    await page.locator('#offer-carousel').focus();
    await page.keyboard.press('End');
    await expectText('#offer-count', '03 / 03');
    await click('#challenge-dots [data-index="0"]');
    await click('#offer-dots [data-index="0"]');

    const viewport = page.locator('#challenge-carousel');
    await viewport.scrollIntoViewIfNeeded();
    const box = await viewport.boundingBox();
    await page.mouse.move(box.x + box.width * .8, box.y + 55);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .1, box.y + 55, { steps: 12 });
    await page.mouse.up();
    await page.locator('#challenge-count').filter({ hasText: '02 / 03' }).waitFor();
    assert.deepEqual((await saved()).joined, [], 'Dragging never joins a challenge');
    await page.locator('#challenge-carousel').evaluate(element => { element.scrollLeft = 0; });
    await page.locator('#challenge-count').filter({ hasText: '01 / 03' }).waitFor();

    await challenge();
    await assertMobileDetail();
    await click('#theme');
    assert.equal(await page.locator('#phone-detail-view').isVisible(), true, 'Changing theme keeps the phone screen open');
    await click('#theme');
    await click('button[data-channel="web"]');
    assert.equal(await page.locator('#phone-detail-view').isVisible(), false, 'Changing channels closes the phone screen');
    assert.equal(await page.locator('#rewards-view').isVisible(), true);
    await challenge();
    assert.equal(await page.locator('#detail-dialog').evaluate(dialog => dialog.open), true, 'Website retains its detail modal');
    assert.equal(await page.locator('#detail-dialog #dialog-body').count(), 1);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#detail-dialog').evaluate(dialog => dialog.open), false);
    await click('button[data-channel="mobile"]');
    await challenge();
    await page.locator('.mobile-nav [data-page="home"]').focus();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#rewards-view').isVisible(), true, 'Escape works from the app navigation');
    await challenge();
    await click('.mobile-nav [data-page="home"]');
    assert.equal(await page.locator('#phone-detail-view').isVisible(), false);
    assert.equal(await page.locator('#home-view').isVisible(), true, 'App navigation exits the detail screen');
    await click('.mobile-nav [data-trip]');
    await assertMobileDetail();
    assert.equal(await page.locator('#back-detail').getAttribute('aria-label'), 'Back to your journey');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#home-view').isVisible(), true, 'Escape returns from the phone screen');
    await rewards();

    for (const width of [1500, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const channel of ['mobile', 'web']) {
        await click('button[data-channel="' + channel + '"]');
        for (const dark of [false, true]) {
          if ((await page.locator('#theme').getAttribute('aria-pressed') === 'true') !== dark) await click('#theme');
          await page.waitForTimeout(100);
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'No page overflow at ' + width + '/' + channel);
          assert.equal(await page.locator('.customer-scroll').evaluate(el => el.scrollWidth <= el.clientWidth + 1), true, 'No customer overflow');
          const logoFits = await page.locator('#customer-logo').evaluate(logo => {
            const image = logo.getBoundingClientRect();
            const header = document.querySelector('#customer-header').getBoundingClientRect();
            return image.left >= header.left && image.right <= header.right &&
              image.top >= header.top && image.bottom <= header.bottom;
          });
          assert.equal(logoFits, true, 'The logo fits within the customer header');
          assert.equal(await page.locator('.simulation-label').count(), 0, 'Simulation banner stays removed');
          assert.equal(await page.locator('img').evaluateAll(images => images.every(img => img.complete && img.naturalWidth > 0)), true);
          if (width === 1500) await screenshot(channel + (dark ? '-dark' : '-light'));
          await challenge();
          if (channel === 'mobile') {
            await assertMobileDetail();
            await assertPhoneActionVisible('[data-join="extras"]');
            if (width === 1500 && dark) await screenshot('mobile-challenge-dark');
          }
          else assert.equal(await page.locator('#detail-dialog').evaluate(dialog => dialog.open), true);
          await back();
        }
      }
    }

    await page.setViewportSize({ width: 1500, height: 1100 });
    await reset(); await click('button[data-channel="web"]'); await rewards();
    await join(); await challenge(); await click('[data-action="extras"]');
    await buy('seat', false);
    assert.equal(await page.locator('#detail-dialog').evaluate(dialog => dialog.open), true);
    await click('[data-buy="seat"]');
    await expectText('#dialog-body', '1,000 bonus Avios pending (simulated)');
    await click('[data-action="achievement"]');
    await click('button[data-channel="mobile"]');
    await expectText('#achievement', 'Challenge completed');
    await challenge();
    await assertMobileDetail();
    await expectText('#dialog-body', 'Challenge completed');
    await back();

    await reset(); await rewards(); await buy('seat', false);
    await click('#dialog-body [data-challenge="extras"]');
    await assertMobileDetail();
    await expectText('#dialog-body', '1,000 bonus Avios');
    await click('[data-join="extras"]');
    await back();
    assert.equal(await page.evaluate(() => document.activeElement.matches('#offer-track [data-offer="seat"]')), true,
      'Back returns to the original offer after viewing the challenge');

    await click('button[data-channel="mobile"]');
    await reset(); await rewards();
    await page.context().setOffline(true);
    await join(); await buy('seat'); await click('[data-action="achievement"]');
    await expectText('#achievement', 'Challenge completed');
    await page.context().setOffline(false);
    const cleanSwitch = page.getByRole('switch', { name: 'Hide recording controls' });
    assert.equal(await cleanSwitch.getAttribute('aria-checked'), 'false');
    assert.equal(await cleanSwitch.innerText(), '', 'Recording switch has no visible text');
    await click('#clean-view');
    assert.equal(await page.locator('.presenter-bar').isVisible(), false);
    assert.equal(await cleanSwitch.getAttribute('aria-checked'), 'true');
    await page.reload();
    assert.equal(await cleanSwitch.getAttribute('aria-checked'), 'true', 'Recording switch persists after reload');
    assert.equal(await page.locator('.presenter-bar').isVisible(), false);
    assert.equal(await page.locator('.simulation-label').count(), 0, 'Clean recording keeps the simulation banner removed');
    await cleanSwitch.focus();
    await page.keyboard.press('Space');
    assert.equal(await cleanSwitch.getAttribute('aria-checked'), 'false');
    assert.equal(await page.locator('.presenter-bar').isVisible(), true);
    await click('#notes-toggle');
    await click('#presenter-notes summary');
    await expectText('#presenter-notes', 'Simply Aviation');
    await expectText('#presenter-notes', 'CC BY-SA 4.0');
    assert.equal(await page.locator('#notes-toggle').getAttribute('aria-expanded'), 'true');
    assert.equal(await page.evaluate(() => navigator.serviceWorker ? navigator.serviceWorker.controller === null : true), true);

    copied = await fs.mkdtemp(path.join(os.tmpdir(), 'qatar-recording-test-'));
    await fs.cp(root, path.join(copied, 'portable'), { recursive: true });
    const portable = await context.newPage();
    await portable.goto(pathToFileURL(path.join(copied, 'portable/index.html')).href);
    await portable.waitForSelector('.challenge-card', { state: 'attached' });
    assert.equal(await portable.locator('#storage-warning').isVisible(), false);
    assert.equal(await portable.locator('img').evaluateAll(images => images.every(img => img.complete && img.naturalWidth)), true);
    await portable.locator('.rewards-invitation').click();
    await portable.locator('#challenge-track [data-challenge="extras"]').click();
    await portable.locator('[data-join="extras"]').click();
    await portable.locator('[data-action="extras"]').click();
    await portable.locator('#offer-track [data-offer="seat"]').click();
    await portable.locator('[data-buy="seat"]').click();
    assert.ok((await portable.locator('#dialog-body').textContent()).includes('1,000 bonus Avios pending (simulated)'));
    await portable.close();

    const broken = await browser.newContext();
    await broken.route(logoUrl, route => route.fulfill({
      path: path.join(root, 'assets/qatar-aircraft.jpg'), contentType: 'image/jpeg',
    }));
    await broken.addInitScript(() => {
      Object.defineProperty(window, 'sessionStorage', { get() { throw new DOMException('Storage denied', 'SecurityError'); } });
    });
    const restricted = await broken.newPage();
    await restricted.goto(pathToFileURL(path.join(root, 'index.html')).href);
    await restricted.waitForSelector('.challenge-card', { state: 'attached' });
    assert.equal(await restricted.locator('#storage-warning').isVisible(), true, 'Storage failure is explicit');
    await restricted.locator('.rewards-invitation').click();
    await restricted.locator('#challenge-track [data-challenge="extras"]').click();
    await restricted.locator('[data-join="extras"]').click();
    await restricted.locator('[data-action="extras"]').click();
    await restricted.locator('#offer-track [data-offer="seat"]').click();
    await restricted.locator('[data-buy="seat"]').click();
    assert.ok((await restricted.locator('#dialog-body').textContent()).includes('1,000 bonus Avios pending (simulated)'),
      'Storage restriction does not prevent the in-memory recording');
    await restricted.close();
    await broken.close();

    const unavailableLogo = await browser.newContext();
    await unavailableLogo.route(logoUrl, route => route.abort());
    const offlineLogoPage = await unavailableLogo.newPage();
    await offlineLogoPage.goto(pathToFileURL(path.join(root, 'index.html')).href);
    await offlineLogoPage.locator('#brand-fallback').waitFor({ state: 'visible' });
    assert.equal(await offlineLogoPage.locator('#customer-logo').isVisible(), false);
    assert.ok((await offlineLogoPage.locator('#asset-warning').innerText()).includes('shared customer logo could not be loaded'));
    await unavailableLogo.close();

    await page.evaluate(storageKey => { sessionStorage.setItem('unrelatedLabPreference', 'keep'); sessionStorage.setItem(storageKey, '{bad-json'); }, key);
    await page.reload();
    assert.equal(await page.locator('#storage-warning').isVisible(), true, 'Corrupt storage is not silently accepted');
    await reset();
    assert.equal(await page.evaluate(() => sessionStorage.getItem('unrelatedLabPreference')), 'keep', 'Reset preserves unrelated storage');
    assert.deepEqual(errors, [], 'No runtime or CSP console errors');
    assert.deepEqual(external, [], 'No unexpected external requests');
    console.log('Qatar local recording: flow, logo, guards, carousels, layouts, offline operation, portability and storage recovery passed.');
  } catch (error) {
    await screenshot('failure');
    console.error('Recording state at failure:', await saved());
    throw error;
  } finally {
    await context.close();
    await browser.close();
    if (copied) await fs.rm(copied, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
