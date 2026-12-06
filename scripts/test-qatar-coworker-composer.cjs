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
    const campaignFrame = page.frameLocator('#test-campaign-preview iframe');
    const logo = campaignFrame.getByRole('img', { name: 'Qatar Airways', exact: true });
    await logo.evaluate(image => image.decode());
    assert(await logo.evaluate(image => image.naturalWidth > 0), 'Supplied Qatar Airways logo loads offline');
    assert.match(await campaignFrame.locator('body').evaluate(body => getComputedStyle(body).fontFamily), /Jotia.*Source Sans 3/i, 'Qatar page prefers Jotia with an embedded fallback');
    assert.equal(await campaignFrame.locator('body').evaluate(async body => {
      await body.ownerDocument.fonts.ready;
      return body.ownerDocument.fonts.check('13px "Source Sans 3"');
    }), true, 'Offline fallback font loads inside the preview');
    assert.equal(await cards.count(), 2, 'Both campaign travel cards have images');
    for (const image of await cards.all()) {
      await image.evaluate(image => image.decode());
      assert(await image.evaluate(image => image.naturalWidth > 0), 'Campaign card image loads');
    }
    const emailImages = page.locator('#test-campaign-emails .qa-email-feature img');
    const emailLogos = page.locator('#test-campaign-emails .qa-email-logo');
    assert.equal(await emailLogos.count(), 2, 'Both email previews show the Qatar Airways logo');
    for (const emailLogo of await emailLogos.all()) {
      await emailLogo.evaluate(image => image.decode());
      assert.equal(await emailLogo.getAttribute('src'), await logo.getAttribute('src'), 'Email and campaign page use the same logo');
      assert(await emailLogo.evaluate(image => image.naturalWidth > 0), 'Email logo loads offline');
    }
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
    await page.evaluate(() => showPage(true, true));
    for (const device of ['desktop', 'mobile']) {
      const button = page.locator(`#modal [data-device="${device}"]`);
      await button.click();
      assert.equal(await button.getAttribute('aria-pressed'), 'true');
      assert.equal(await button.evaluate(el => getComputedStyle(el).color), 'rgb(255, 255, 255)', `Selected ${device} text is white`);
    }
    await page.locator('#modal').getByRole('button', { name: /close/i }).click();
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
    assert.match(await page.evaluate(() => scenes[1].prompt),
      /scope.*capacity.*deliverables.*dependencies.*approval milestones/i);
    const executionPlan = page.locator('.exchange:last-child .flow-detail').filter({ hasText: 'Review the draft execution plan' });
    await executionPlan.locator('summary').click();
    const crmRow = executionPlan.locator('tr').filter({ hasText: 'Configure audience and email journey' });
    assert.match(await crmRow.textContent(), /Lina Mansour.*Jul 19, 2027.*Jul 23, 2027/);
    assert.doesNotMatch(await executionPlan.textContent(), /Assignment required|Dates require confirmation/);
    assert.match(await executionPlan.textContent(), /Confirm team capacity and dates before project creation/);
    assert.match(await executionPlan.textContent(), /Draft plan/);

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

    const flow = await open({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    assert.deepEqual(await flow.evaluate(() => scenes.map(scene => scene.phase)),
      [0, 1, 1, 2, 2, 3, 4, 4, 5, 6, 7], 'The flow includes a separate branding correction prompt');
    assert.match(await flow.evaluate(() => scenes[2].prompt), /ask maya/i);
    assert.match(await flow.evaluate(() => scenes[7].prompt), /have omar.*samira review/i);
    await flow.evaluate(() => jump(2));
    assert.match(await flow.locator('.exchange:last-child').innerText(), /large red F1 mark.*rear/i);
    await flow.evaluate(() => advance(false));
    assert.match(await flow.locator('#next-prompt').innerText(), /correct the aircraft/i);
    await flow.locator('#next-button').click();
    await flow.evaluate(() => finish());
    assert.match(await flow.locator('.exchange:last-child').innerText(), /small white F1 mark near the nose/i);
    assert.match(await flow.locator('.exchange:last-child').innerText(), /human approval still required/i);
    const corrected = flow.locator('.exchange:last-child img[data-asset-id="aircraft-video-reviewed"]');
    assert.equal(await corrected.isVisible(), true, 'The next response visibly shows the corrected aircraft');
    await corrected.evaluate(image => image.decode());
    assert(await corrected.evaluate(image => image.naturalWidth > 0), 'Corrected image loads');
    const correctionPanel = flow.locator('.exchange:last-child [data-brand-correction]');
    assert.equal(await correctionPanel.evaluate(panel => getComputedStyle(panel).backgroundColor), 'rgb(23, 23, 23)', 'The correction uses the dark brand-review background');
    assert.equal(await correctionPanel.locator('.aircraft-mark-detail p').first().evaluate(text => getComputedStyle(text).color), 'rgb(243, 243, 243)', 'Aircraft detail remains readable against the dark background');
    await flow.evaluate(() => jump(3));
    const assetReview = flow.locator('.exchange:last-child');
    assert.match(await assetReview.innerText(), /approved campaign assets/i);
    assert.match(await assetReview.innerText(), /Nadia’s rights and usage approval recorded in Workfront task 2\.3/i);
    assert.match(await assetReview.innerText(), /UK and Germany.*campaign page and follow-up/i);
    assert.match(await assetReview.innerText(), /490 × 220/i);
    await flow.evaluate(() => jump(4));
    const pageDraft = flow.locator('.exchange:last-child');
    assert.match(await pageDraft.innerText(), /page remains unpublished/i);
    await pageDraft.locator('.flow-detail').filter({ hasText: 'Review SEO and accessibility findings and recheck' }).locator('summary').first().click();
    const preflight = pageDraft.locator('[data-preflight]');
    assert.equal(await preflight.count(), 2);
    assert.equal(await preflight.nth(0).getAttribute('data-fixed'), 'false');
    assert.equal(await preflight.nth(0).locator('[data-opportunities]').getAttribute('data-opportunities'), '4');
    assert.equal(await preflight.nth(1).getAttribute('data-fixed'), 'true');
    assert.equal(await preflight.nth(1).locator('[data-opportunities]').getAttribute('data-opportunities'), '0');

    await flow.evaluate(() => { jump(4); state.index++; render(); });
    const combinedReview = flow.locator('.exchange:last-child');
    await combinedReview.getByText('Review traveller questions and source evidence').click();
    assert.match(await combinedReview.innerText(), /Reddit.*YouTube/s);
    assert.match(await combinedReview.innerText(), /page-update brief/i);
    assert.match(await combinedReview.innerText(), /AI-agent HTML before and after Recover Content Visibility/i);
    assert.match(await combinedReview.innerText(), /nothing has been published or deployed/i);
    assert.equal(await combinedReview.locator('[data-agent-comparison] [data-missing-content]').isVisible(), true);
    assert.equal(await combinedReview.locator('[data-agent-comparison] [data-recovered-content]').isVisible(), true);
    const agentBefore = combinedReview.frameLocator('[data-agent-version="before"] iframe');
    const agentAfter = combinedReview.frameLocator('[data-agent-version="after"] iframe');
    for (const preview of [agentBefore, agentAfter]) {
      assert.equal(await preview.locator('.brand-logo').count(), 1, 'Agent preview renders the Qatar page');
      assert.equal(await preview.locator('.hero img').evaluate(image => image.complete && image.naturalWidth > 0), true, 'Campaign artwork renders in the agent preview');
    }
    assert.equal(await agentBefore.locator('.race-planning').count(), 0);
    assert.equal(await agentAfter.locator('.race-planning').count(), 1);
    assert.equal(await agentBefore.locator('a[href="#race-day-planning"]').count(), 0);
    assert.equal(await agentAfter.locator('script[type="application/ld+json"]').count(), 1);
    assert.match(await combinedReview.innerText(), /rendered examples of agent-readable HTML, not AI-generated answers/i);
    await combinedReview.getByRole('button', { name: /expand AI-agent before/i }).click();
    const agentPreview = flow.getByRole('dialog');
    assert.match(await agentPreview.innerText(), /illustrative draft preview only/i);
    assert.match(await agentPreview.innerText(), /after proposed optimisation/i);
    assert.equal(await agentPreview.locator('[data-recovered-content]').isVisible(), true);
    assert.equal(await agentPreview.frameLocator('[data-agent-version="before"] iframe').locator('.race-planning').count(), 0);
    assert.equal(await agentPreview.frameLocator('[data-agent-version="after"] iframe').locator('.race-planning').count(), 1);
    await agentPreview.getByRole('button', { name: /close/i }).click();
    await flow.evaluate(() => jump(6));
    assert.match(await flow.locator('.exchange:last-child').innerText(), /Illustrative journey logic.*Not a live or executable/i);
    await flow.evaluate(() => jump(7));
    assert.equal(await flow.locator('.exchange:last-child [data-skill-suggestion]').count(), 1, 'The learning loop proposes a reusable skill');
    assert.match(await flow.locator('.exchange:last-child').innerText(), /hypothetical approved launch/i);
    const attribution = flow.locator('.exchange:last-child [data-attribution-story]');
    assert.match(await attribution.innerText(), /QAR 5,000 per retained booking assumed/i);
    assert.match(await attribution.innerText(), /not net revenue, ROI or a causal lift/i);
    assert.match(await attribution.innerText(), /different last campaign-message click/i);
    const expectedCredits = {
      first: [1200, 1080, 1000, 800],
      last: [1000, 800, 1200, 1080],
      linear: [1000, 3080 / 3, 3280 / 3, 960]
    };
    for (const [model, expected] of Object.entries(expectedCredits)) {
      const control = flow.locator(`.exchange:last-child [data-attribution-story] [data-model="${model}"]`);
      await control.focus();
      await flow.keyboard.press('Enter');
      const updated = flow.locator('.exchange:last-child [data-attribution-story]');
      assert.equal(await updated.locator(`[data-model="${model}"]`).getAttribute('aria-pressed'), 'true');
      assert.equal(await updated.locator(`[data-model="${model}"]`).evaluate(el => el === document.activeElement), true, 'Model change preserves keyboard focus');
      assert.equal(await flow.evaluate(() => state.index), 10, 'Selecting a model does not advance the story');
      const credits = await updated.locator('[data-credit]').evaluateAll(rows => rows.map(row => Number(row.dataset.credit)));
      credits.forEach((value, index) => assert(Math.abs(value - expected[index]) < 0.00001));
      assert(Math.abs(credits.reduce((sum, value) => sum + value, 0) - 4080) < 0.00001);
      assert(Math.abs(credits.reduce((sum, value) => sum + value * 5000, 0) - 20400000) < 0.00001);
      const shownRevenue = await updated.locator('.attribution-amount').allTextContents();
      assert.equal(shownRevenue.reduce((sum, amount) => sum + Math.round(Number(amount.match(/QAR ([\d.]+)m/)[1]) * 100), 0), 2040);
    }
    await flow.evaluate(() => render());
    assert.equal(await flow.locator('.exchange:last-child [data-model="linear"]').getAttribute('aria-pressed'), 'true', 'Model selection survives a rerender');
    await flow.evaluate(() => restart());
    for (let index = 0; index < 11; index++) {
      await flow.evaluate(() => advance(false));
      assert.equal(await flow.evaluate(() => state.pending), index, 'The next prompt is available in sequence');
      await flow.locator('#next-button').click();
      await flow.evaluate(() => finish());
      assert.equal(await flow.evaluate(() => state.index), index);
    }
    assert.equal(await flow.locator('.exchange').count(), 11);
    await flow.close();

    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const analytics = await open({ viewport, reducedMotion: 'reduce' });
      await analytics.evaluate(() => jump(7));
      const dashboard = analytics.locator('.exchange:last-child [data-attribution-story]');
      assert.equal(await dashboard.isVisible(), true);
      assert.equal(await dashboard.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true, 'Attribution dashboard fits the viewport');
      assert.equal(await dashboard.locator('[data-model]').count(), 3);
      await analytics.close();

      const journey = await open({ viewport, reducedMotion: 'reduce' });
      await journey.evaluate(() => jump(6));
      const preview = journey.getByRole('button', { name: 'Open simulated journey canvas' });
      assert.equal(await preview.count(), 1, 'Activation exposes the journey canvas directly');
      const embedded = journey.locator('.journey-preview');
      assert.match(await embedded.innerText(), /Audience entry[\s\S]*Initial Email[\s\S]*Initial Push[\s\S]*Initial WhatsApp[\s\S]*Wait 5 days[\s\S]*Follow-up Email[\s\S]*Exit journey/);
      const sceneIndex = await journey.evaluate(() => state.index);
      const embeddedScroller = embedded.getByRole('region', { name: /scroll horizontally/i });
      assert.equal(await embeddedScroller.evaluate(el => el.scrollWidth > el.clientWidth), true, 'Embedded journey overflows horizontally');
      for (let i = 0; i < 12; i++) await embedded.getByRole('button', { name: /later steps/i }).click();
      assert.equal(await embeddedScroller.evaluate(el => {
        const bounds = el.getBoundingClientRect();
        const last = el.querySelector('.complete').getBoundingClientRect();
        return last.left >= bounds.left && last.right <= bounds.right;
      }), true, 'Embedded controls reveal the final journey activity');
      await embedded.getByRole('button', { name: /earlier steps/i }).click();
      assert.equal(await embeddedScroller.evaluate(el => el.scrollLeft < el.scrollWidth - el.clientWidth), true, 'Embedded controls move back');
      await embeddedScroller.evaluate(el => { el.scrollLeft = 0; });
      await embeddedScroller.focus();
      await journey.keyboard.press('ArrowRight');
      await journey.waitForFunction(() => document.querySelector('.journey-preview .ajo-flow-window').scrollLeft > 0);
      assert.equal(await journey.evaluate(() => state.index), sceneIndex, 'Scrolling does not advance the story');
      const embeddedPush = embedded.locator('[data-action="journey-message"][data-channel="push"][data-follow="false"]');
      await embeddedPush.click();
      assert.equal(await embeddedPush.getAttribute('aria-expanded'), 'true', 'Embedded message expands on the canvas');
      assert.equal(await embedded.locator('.journey-inline-content:visible .journey-push-notification').count(), 1);
      assert.equal(await journey.locator('dialog[open]').count(), 0, 'Embedded preview opens no dialog');
      const embeddedEmail = embedded.locator('[data-action="journey-message"][data-channel="email"][data-follow="false"]');
      await embeddedEmail.click();
      assert.equal(await embeddedPush.getAttribute('aria-expanded'), 'false', 'Selecting another activity collapses the previous preview');
      assert.equal(await embeddedEmail.getAttribute('aria-expanded'), 'true');
      await embeddedEmail.click();
      assert.equal(await embedded.locator('.journey-inline-content:visible').count(), 0, 'Embedded message collapses');
      await preview.click();
      const dialog = journey.getByRole('dialog');
      assert.equal(await dialog.isVisible(), true);
      assert.match(await dialog.innerText(), /Illustrative draft.*Not a live or executable[\s\S]*No messages have been sent/i);
      assert.match(await dialog.innerText(), /consent, booking changes and the campaign cutoff[\s\S]*separate authorised publication/i);
      assert.equal(await dialog.locator('[data-journey-diagram] .ajo-flow-node').count(), 15);
      assert.equal(await dialog.locator('.ajo-flow-node .ajo-flow-icon svg').count(), 15, 'Every journey activity has a vector icon');
      assert.equal(await dialog.locator('.ajo-flow-node .ajo-flow-icon[aria-hidden="true"]').count(), 15, 'Decorative icons are hidden from assistive technology');
      assert.match(await dialog.locator('.no-followup').innerText(), /No follow-up for bookers, ineligible profiles or no permitted channel/);
      assert.equal(await dialog.locator('.ajo-flow-node.message').count(), 6, 'The canvas has initial and follow-up paths for each channel');
      assert.match(await dialog.locator('.eligibility').innerText(), /permitted channel/i, 'The eligibility check handles profiles without a permitted channel');
      const wires = await dialog.locator('.ajo-flow-wires path').getAttribute('d');
      assert.match(wires, /M490 267 C510 267 500 577 530 577/, 'Initial exit branches from eligibility');
      assert.doesNotMatch(wires, /M620 309 V535/, 'Initial channel selection does not connect to the exit');
      assert.equal(await dialog.locator('.ajo-flow-node.message img').count(), 0, 'Message content is hidden until a node is selected');
      assert.equal(await dialog.locator('.journey-inline-content:visible').count(), 0, 'No content preview opens automatically');
      assert.equal(await dialog.locator('.journey-inline-content').evaluateAll(nodes => nodes.every(node => node.innerHTML === '')), true, 'Message content is not rendered before selection');
      assert.equal(await journey.evaluate(() => state.index), sceneIndex, 'Opening the canvas does not advance the story');
      const scroller = dialog.getByRole('region', { name: /scroll horizontally/i });
      assert.equal(await scroller.evaluate(el => el.scrollWidth > el.clientWidth), true, 'The full journey is scrollable');
      assert.equal(await scroller.evaluate(el => el.scrollLeft), 0, 'The canvas opens at the start of the journey');
      await scroller.focus();
      await journey.keyboard.press('ArrowRight');
      await journey.waitForFunction(() => document.querySelector('#modal .ajo-flow-window').scrollLeft > 0);
      assert(await scroller.evaluate(el => el.scrollLeft > 0), 'The journey is keyboard-scrollable');
      const previous = dialog.getByRole('button', { name: /earlier steps/i });
      const next = dialog.getByRole('button', { name: /later steps/i });
      const position = dialog.getByRole('slider', { name: 'Journey position' });
      for (let i = 0; i < 12 && await next.isEnabled(); i++) await next.click();
      assert.equal(await next.isDisabled(), true, 'Later steps reaches the end');
      assert.equal(await scroller.evaluate(el => {
        const bounds = el.getBoundingClientRect();
        const last = el.querySelector('.complete').getBoundingClientRect();
        return last.left >= bounds.left && last.right <= bounds.right;
      }), true, 'The final journey activity is fully visible');
      assert.equal(await position.getAttribute('aria-valuetext'), '100% across the journey');
      await previous.click();
      assert.equal(await next.isEnabled(), true, 'Earlier steps moves back from the end');
      await position.fill('0');
      assert.equal(await scroller.evaluate(el => el.scrollLeft), 0, 'The position control returns to the start');
      assert.equal(await previous.isDisabled(), true);
      assert.equal(await dialog.locator('.journey-pan-controls').evaluate(el => el.scrollWidth <= el.clientWidth), true, 'Navigation controls fit the viewport');
      for (const [channel, follow] of [['email', false], ['email', true], ['push', false], ['push', true], ['whatsapp', false], ['whatsapp', true]]) {
        const node = dialog.locator(`[data-action="journey-message"][data-channel="${channel}"][data-follow="${follow}"]`);
        await node.focus();
        await journey.keyboard.press('Enter');
        const card = node.locator('..');
        const content = card.locator('.journey-inline-content');
        assert.equal(await content.isVisible(), true);
        assert.equal(await node.getAttribute('aria-expanded'), 'true');
        assert.match(await content.getAttribute('aria-label'), new RegExp(`${follow ? 'Follow-up' : 'Initial'} ${channel}`, 'i'));
        assert.equal(await journey.locator('dialog[open]').count(), 1, 'Preview stays inside the journey canvas');
        assert.equal(await dialog.locator('.journey-inline-content:visible').count(), 1, 'Only the selected message is expanded');
        assert.match(await content.innerText(), /Illustrative authored content.*No message has been sent/i);
        assert.equal(await card.evaluate(el => {
          const a = el.getBoundingClientRect();
          return [...el.parentElement.querySelectorAll('.ajo-flow-node')].filter(other => other !== el).every(other => {
            const b = other.getBoundingClientRect();
            return a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
          });
        }), true, 'Expanded message does not cover other journey activities');
        assert.equal(await dialog.locator('.ajo-flow-wires path[data-from="eligibility"][data-to="early-exit"]').count(), 1, 'Expanded canvas preserves eligibility exit');
        assert.equal(await dialog.locator('.ajo-flow-wires path[data-from="initial-route"][data-to="early-exit"]').count(), 0);
        assert.equal(await card.evaluate(el => {
          const flow = el.parentElement;
          return [...flow.querySelectorAll('.ajo-flow-wires path[data-from]')].every(path => {
            const from = flow.querySelector(`.ajo-flow-node.${path.dataset.from}`);
            const to = flow.querySelector(`.ajo-flow-node.${path.dataset.to}`);
            const obstacles = [...flow.querySelectorAll('.ajo-flow-node')].filter(item => item !== from && item !== to);
            const length = path.getTotalLength();
            for (let distance = 0; distance <= length; distance += 3) {
              const point = path.getPointAtLength(distance);
              if (obstacles.some(item => point.x > item.offsetLeft + 1 && point.x < item.offsetLeft + item.offsetWidth - 1 &&
                point.y > item.offsetTop + 1 && point.y < item.offsetTop + item.offsetHeight - 1)) return false;
            }
            return true;
          });
        }), true, 'Expanded journey connections do not pass through unrelated activities');
        if (channel === 'email') {
          assert.equal(await content.locator(`[data-message-id="GP27-E0${follow ? '2' : '1'}"]`).count(), 1);
          const image = content.locator('.qa-email-hero img');
          await image.evaluate(el => el.decode());
          assert(await image.evaluate(el => el.naturalWidth > 0), 'Email preview uses the existing campaign image');
        } else {
          assert.match(await content.innerText(), /Qatar Airways/);
          if (channel === 'push') {
            assert.match(await content.locator('.journey-push-heading').innerText(), /Push notification/);
            assert.match(await content.locator('.journey-push-clock').innerText(), /9:41 AM[\s\S]*Monday, June 3/);
            assert.match(await content.locator('.journey-push-notification').innerText(), follow ? /Still planning your Grand Prix trip/ : /Plan your Qatar Grand Prix weekend/);
            assert.equal(await content.evaluate(el => {
              const outer = el.getBoundingClientRect();
              const notification = el.querySelector('.journey-push-notification').getBoundingClientRect();
              return notification.top >= outer.top && notification.bottom <= outer.bottom;
            }), true, 'Push notification is visible without scrolling inside the preview');
          }
          if (channel === 'whatsapp') {
            const image = content.locator('.journey-phone-message img');
            await image.evaluate(el => el.decode());
            assert(await image.evaluate(el => el.naturalWidth > 0), 'WhatsApp preview renders campaign imagery');
          }
        }
        await node.click();
        assert.equal(await content.isVisible(), false, 'Selecting an expanded message collapses it');
        assert.equal(await node.getAttribute('aria-expanded'), 'false');
        assert.equal(await node.evaluate(el => document.activeElement === el), true, 'Collapsing keeps focus on its node');
        assert.equal(await journey.evaluate(() => state.index), sceneIndex);
      }
      await dialog.getByRole('button', { name: /close/i }).click();
      assert.equal(await preview.evaluate(el => document.activeElement === el), true, 'Closing returns focus to the canvas');
      await preview.press('Enter');
      await journey.keyboard.press('Escape');
      assert.equal(await dialog.isVisible(), false, 'Escape closes the canvas');
      assert.equal(await journey.evaluate(() => state.index), sceneIndex);
      await journey.close();
    }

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
      const notes = await open({ viewport, reducedMotion: 'reduce' });
      assert.equal(await notes.locator('#value-toggle').textContent(), '', 'The presenter switch has no visible label');
      assert.equal(await notes.getByRole('switch', { name: 'Show presenter notes' }).count(), 1);
      assert.equal(await notes.evaluate(() => scenes.every(s => valueNotes[s.title])), true,
        'Each shortened-flow scene has a value note');
      assert.equal(await notes.evaluate(() => $('value-note').hidden), true, 'No value note on home');
      if (viewport.width === 1440) {
        const coverage = [
          [/calendar.*CJA.*Workfront.*brief/i, /campaign.*launch/i],
          [/capacity.*CRM.*dependencies.*Lina.*assigned.*capacity.*dates/i, /owners.*review.*project/i],
          [/Maya.*scope.*capacity.*milestones/i, /owners.*human decision/i],
          [/artwork.*aircraft.*Brand Intelligence/i, /brand.*correction/i],
          [/correction.*recheck.*Nadia.*separate/i, /human control.*approval/i],
          [/Illustrative coverage.*approved.*AEM.*Dynamic Media.*Workfront/i, /approved version.*usage scope.*rights.*placements/i],
          [/approved assets.*verified offer details.*Preflight.*SEO.*accessibility.*unpublished/i, /SEO.*accessibility.*before release/i],
          [/Omar.*Samira.*AI-agent.*preview.*guidance.*FAQs/i, /discovery surface.*retrieval.*citations.*not guaranteed/i],
          [/CJA.*AEP.*audience.*channels.*STO.*AJO.*email.*push.*timing.*scenarios/i, /eligible.*guaranteed uplift/i],
          [/audience.*email.*push.*WhatsApp.*consent.*timing.*follow-up.*tests.*publication/i, /cross-channel.*preferences.*opted out/i],
          [/later-launch.*channel attribution.*booking value.*campaign results.*Workfront.*brief.*skill/i, /controlled test.*future planning.*fresh evidence/i]
        ];
        for (const [index, [proof, value]] of coverage.entries()) {
          await notes.evaluate(index => { state.index = index; renderValueNote(); }, index);
          assert.match(await notes.locator('#vn-proof').textContent(), proof, `Scene ${index + 1} explains what Coworker shows`);
          assert.match(await notes.locator('#vn-qr').textContent(), value, `Scene ${index + 1} explains the Qatar Airways value`);
          if (index === 1) {
            const planProof = await notes.locator('#vn-proof').textContent();
            assert.match(planProof, /Lina is assigned to the CRM task/i);
            assert.doesNotMatch(planProof, /proposed CRM owner/i);
          }
        }
        await notes.evaluate(() => { state.index = -1; renderValueNote(); });
      }
      await notes.evaluate(() => advance(true));
      await notes.waitForFunction(() => $('next-prompt').textContent === scenes[0].prompt);
      assert.equal(await notes.evaluate(() => $('value-note').hidden), true, 'Hidden while typing');
      await notes.locator('#next-button').click();
      await notes.waitForFunction(() => state.stage === 'thinking');
      assert.equal(await notes.evaluate(() => $('value-note').hidden), true, 'Hidden while thinking');
      await notes.waitForFunction(() => state.index === 0 && !state.busy);
      assert.equal(await notes.locator('#vn-eyebrow').textContent(), await notes.evaluate(() => phases[scenes[0].phase][0]));
      assert.equal(await notes.evaluate(() => $('vn-value').textContent), await notes.evaluate(() => valueNotes[scenes[0].title][0]));
      assert.equal(await notes.locator('#value-note').evaluate(el => el.classList.contains('collapsed')), true, 'Value starts minimised');
      assert.equal(await notes.getByRole('button', { name: 'Show value' }).textContent(), '✦ Value');
      const pillAlignment = await notes.locator('#value-note .vn-pill').evaluate(button => {
        const outer = button.parentElement.getBoundingClientRect();
        const inner = button.getBoundingClientRect();
        return {
          x: inner.left + inner.width / 2 - (outer.left + outer.width / 2),
          y: inner.top + inner.height / 2 - (outer.top + outer.height / 2)
        };
      });
      assert(Math.abs(pillAlignment.x) < 1 && Math.abs(pillAlignment.y) < 1, 'Minimised Value label is centred');
      await notes.getByRole('button', { name: 'Show value' }).click();
      assert.equal(await notes.locator('#value-note').evaluate(el => el.classList.contains('collapsed')), false);
      assert.equal(await notes.locator('#value-note .vn-close').evaluate(el => document.activeElement === el), true);
      const position = await notes.locator('#value-note').evaluate(el => {
        const r = el.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width, font: parseFloat(getComputedStyle(el).fontSize) };
      });
      assert(Math.abs(position.x - viewport.width / 2) < 1 && Math.abs(position.y - viewport.height / 2) < 1, 'Expanded value is centred');
      assert(position.width >= Math.min(700, viewport.width - 32) && position.font >= 18, 'Expanded value is readable');
      await notes.locator('#value-note .vn-value').click();
      assert.deepEqual(await notes.evaluate(() => [state.index, state.busy]), [0, false], 'Note clicks must not advance');
      await notes.locator('#value-note .vn-close').click();
      assert.equal(await notes.evaluate(() => $('value-note').classList.contains('collapsed')), true);
      await notes.locator('#value-note .vn-pill').click();
      assert.equal(await notes.evaluate(() => $('value-note').classList.contains('collapsed')), false);
      await notes.evaluate(() => jump(1));
      assert.equal(await notes.locator('#value-note').evaluate(el => el.classList.contains('collapsed')), true, 'A new scene starts minimised');
      await notes.locator('#value-toggle').click();
      assert.deepEqual(await notes.evaluate(() => [$('value-note').hidden, state.index, state.busy,
        $('value-toggle').getAttribute('aria-checked')]), [true, await notes.evaluate(() => scenes.findIndex(s => s.phase === 1)), false, 'false'], 'Toggle hides without advancing');
      await notes.reload();
      await notes.evaluate(() => jump(7));
      assert.equal(await notes.evaluate(() => $('value-note').hidden), true, 'Off state persists');
      await notes.keyboard.press('v');
      assert.equal(await notes.evaluate(() => $('vn-value').textContent), await notes.evaluate(() => valueNotes[scenes[state.index].title][0]), 'V re-enables the landed scene note');
      const box = await notes.evaluate(() => { const r = $('value-note').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0; });
      assert.equal(box, true, 'Value note stays inside the viewport');
      await notes.evaluate(() => { delete valueNotes[scenes[state.index].title]; render(); });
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
