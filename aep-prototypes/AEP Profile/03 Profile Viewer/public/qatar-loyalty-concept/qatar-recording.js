(function () {
  'use strict';
  const KEY = 'qatarLoyaltyRecording.v1';
  const $ = id => document.getElementById(id);
  const money = value => new Intl.NumberFormat('en-GB', {
    style: 'currency', currency: 'GBP', maximumFractionDigits: 0,
  }).format(value);
  const number = value => value.toLocaleString('en-GB');
  const offers = [
    { id: 'seat', name: 'Room to make yourself comfortable', short: 'Extra-legroom seat', price: 50,
      image: 'qatar-economy.jpg', alt: 'An actual Qatar Airways Economy cabin',
      description: 'Stretch out and settle into your journey with extra legroom.',
      detail: 'One illustrative extra-legroom seat for Alex on the London to Doha flight. No real seat is selected or reserved.',
      note: 'Economy cabin photograph; not a specific seat or aircraft allocation.', eligible: true, badge: 'YOUR COMFORT, ELEVATED' },
    { id: 'baggage', name: 'Bring a little more of your world', short: 'Additional baggage', price: 30,
      image: 'qatar-aircraft.jpg', alt: 'Qatar Airways Airbus A350 in flight',
      description: 'Make space for the things you love with an extra 5 kg of baggage.',
      detail: 'An illustrative 5 kg baggage add-on for the London to Doha flight. Real baggage rules, route pricing and availability vary.',
      note: 'Illustrative allowance and price for this recording.', eligible: true, badge: 'MORE ROOM FOR YOUR PLANS' },
    { id: 'lounge', name: 'Take a moment before take-off', short: 'Doha lounge visit', price: 65,
      image: 'qatar-lounge-dining.jpg', alt: 'Dining in Qatar Airways Al-Mourjan Garden Lounge in Doha',
      description: 'A taste of something special before a future departure from Doha.',
      detail: 'A separate illustrative lounge visit for a future departure from Doha, not this flight from London. It is not included in either flight-extras challenge.',
      note: 'Photograph of Al-Mourjan Garden Lounge dining; no actual lounge access.', eligible: false, badge: 'SAVOUR THE JOURNEY' },
  ];
  const challenges = [
    { id: 'extras', name: 'A little extra. A more rewarding journey.', reward: 1000, goal: 50,
      image: 'qatar-economy.jpg', alt: 'The Economy cabin of a Qatar Airways Boeing 777',
      eyebrow: 'MAKE YOUR FLIGHT YOURS',
      description: 'Spend £50 on eligible flight extras before departure. Get closer to your next adventure.',
      terms: 'Join first · seat & baggage extras · before departure',
      rules: ['Join before making your demo purchase.', 'Spend £50 in total on the seat and/or baggage add-ons for booking DEMOQR.',
        'Lounge purchases and purchases before joining do not count.', 'This recording uses a fixed pre-departure scene; no real expiry or payment is processed.'] },
    { id: 'return', name: 'Your next chapter starts here.', reward: 2500, goal: 1,
      image: 'doha.jpeg', alt: 'Doha West Bay towers',
      eyebrow: 'A REASON TO RETURN',
      description: 'Book another Qatar Airways journey within 90 days and unlock a little more possibility.',
      terms: 'Join first · a second booking · within 90 days',
      rules: ['An illustrative challenge for a second flight booking within 90 days of joining.',
        'Ancillary purchases on your existing booking never count as a second booking.',
        'You can join and explore this challenge here. A new-flight booking flow is outside this recording.'] },
    { id: 'bundle', name: 'Two thoughtful touches. One extra reward.', reward: 1500, goal: 2,
      image: 'qatar-aircraft.jpg', alt: 'Qatar Airways A350 with its distinctive burgundy tail',
      eyebrow: 'MAKE MORE OF EVERY MILE',
      description: 'Add both a seat extra and additional baggage to your trip to earn a bonus.',
      terms: 'Join first · seat + baggage · before departure',
      rules: ['Join before purchasing both add-ons.', 'Buy the extra-legroom seat and additional baggage for booking DEMOQR.',
        'Each distinct add-on counts once. Lounge visits do not count.', 'This illustrative challenge can run alongside the £50 extras challenge.'] },
  ];
  const initial = () => ({ version: 1, channel: 'mobile', page: 'home', theme: 'light', clean: false,
    joined: [], purchases: [], challengeIndex: 0, offerIndex: 0 });
  let state = initial(), toastTimer, detailFocus = null, detailScrollTop = 0, detailOpen = false;
  const warning = message => {
    $('storage-warning').hidden = false;
    $('storage-warning').textContent = message;
    console.warn('[Qatar recording storage]', message);
  };
  function validState(value) {
    const ids = list => Array.isArray(list) && list.every(id => challenges.some(c => c.id === id)) &&
      new Set(list).size === list.length;
    return value && value.version === 1 && ['mobile', 'web'].includes(value.channel) &&
      ['home', 'rewards'].includes(value.page) && ['light', 'dark'].includes(value.theme) &&
      typeof value.clean === 'boolean' && ids(value.joined) && Array.isArray(value.purchases) &&
      value.purchases.length <= offers.length && new Set(value.purchases.map(p => p?.offerId)).size === value.purchases.length &&
      value.purchases.every(p => p && offers.some(o => o.id === p.offerId) && ids(p.challengeIds) &&
        p.challengeIds.every(id => value.joined.includes(id))) &&
      [value.challengeIndex, value.offerIndex].every(i => Number.isInteger(i) && i >= 0 && i < 3);
  }
  try {
    const saved = sessionStorage.getItem(KEY);
    if (saved !== null) {
      const parsed = JSON.parse(saved);
      if (!validState(parsed)) throw new TypeError('Invalid simulation state');
      state = parsed;
    }
  } catch (error) {
    warning('Saved demo progress is unavailable or invalid (' + error.name +
      '). The opening scene is shown in memory. Use Reset demo to replace this simulation only; other lab data is untouched.');
  }
  function save() {
    try { sessionStorage.setItem(KEY, JSON.stringify(state)); }
    catch (error) {
      warning('This browser cannot save demo progress (' + error.name +
        '). The current walk-through works in memory, but reload continuity is unavailable. Try a browser that allows session storage for local files.');
    }
  }
  function announce(message) {
    clearTimeout(toastTimer);
    $('announcement').textContent = message;
    toastTimer = setTimeout(() => { $('announcement').textContent = ''; }, 4500);
  }
  function progress(challenge) {
    const receipts = state.purchases.filter(p => p.challengeIds.includes(challenge.id));
    let value = 0;
    if (challenge.id === 'extras') value = receipts.reduce((sum, p) => {
      const offer = offers.find(o => o.id === p.offerId);
      return sum + (offer.eligible ? offer.price : 0);
    }, 0);
    if (challenge.id === 'bundle') value = receipts.filter(p => ['seat', 'baggage'].includes(p.offerId)).length;
    return { value, complete: state.joined.includes(challenge.id) && value >= challenge.goal };
  }
  function progressMarkup(challenge) {
    const { value, complete } = progress(challenge);
    const summary = challenge.id === 'extras' ? money(value) + ' of ' + money(challenge.goal) :
      value + ' of ' + challenge.goal + (challenge.id === 'return' ? ' new booking' : ' extras');
    const remaining = challenge.id === 'extras' ? money(Math.max(challenge.goal - value, 0)) + ' to go' :
      challenge.id === 'return' ? 'Your next flight awaits' : 'Seat + additional baggage';
    return '<div class="progress-wrap"><div class="progress-copy"><strong>' + summary + '</strong><span>' +
      (complete ? 'Completed' : 'In progress') + '</span></div><progress value="' + Math.min(value, challenge.goal) +
      '" max="' + challenge.goal + '" aria-label="' + challenge.name + ': ' + summary + '"></progress><small>' +
      (complete ? number(challenge.reward) + ' bonus Avios pending (simulated)' : remaining) + '</small></div>';
  }
  function challengeMarkup(challenge, index) {
    const joined = state.joined.includes(challenge.id), { complete } = progress(challenge);
    const label = complete ? 'CHALLENGE COMPLETED' : joined ? 'YOU ARE IN' : index === 0 ? 'CHOSEN FOR YOUR BOOKING' : 'EXPLORE MORE';
    return '<article class="challenge-card" data-card="' + challenge.id + '" aria-label="' + (index + 1) + ' of 3: ' + challenge.name +
      '"><div class="card-photo"><img class="' + (challenge.id === 'return' ? 'doha-photo' : 'aircraft-photo') +
      '" src="assets/' + challenge.image + '" alt="' + challenge.alt + '" width="600" height="360"><span class="card-label' +
      (complete ? ' complete' : '') + '">' + label + '</span></div><div class="card-body"><p class="eyebrow">' +
      challenge.eyebrow + '</p><h4>' + challenge.name + '</h4><p class="card-description">' + challenge.description +
      '</p>' + (joined ? progressMarkup(challenge) : '') + '<div class="reward-line"><span aria-hidden="true">&#10023;</span>' +
      number(challenge.reward) + ' bonus Avios</div><p class="card-terms">' + challenge.terms +
      '</p><button class="primary-button' + (complete ? ' outline-button' : '') + '" type="button" data-challenge="' +
      challenge.id + '">' + (complete ? 'View achievement' : joined ? 'View your progress' : 'View challenge') + '</button></div></article>';
  }
  function offerMarkup(offer, index) {
    const purchased = state.purchases.some(p => p.offerId === offer.id);
    return '<article class="offer-card" data-card="' + offer.id + '" aria-label="' + (index + 1) + ' of 3: ' + offer.short +
      '"><div class="card-photo"><img src="assets/' + offer.image + '" alt="' + offer.alt +
      '" width="600" height="360"><span class="card-label">' + (purchased ? 'ADDED TO YOUR DEMO' : offer.badge) +
      '</span></div><div class="card-body"><h4>' + offer.name + '</h4><p class="card-description">' + offer.description +
      '</p><div class="offer-price">' + money(offer.price) + ' <small>illustrative price</small></div>' +
      '<button class="primary-button outline-button" type="button" data-offer="' + offer.id + '">' +
      (purchased ? 'View demo receipt' : 'Choose ' + (offer.id === 'seat' ? 'extra legroom' : offer.id === 'baggage' ? 'baggage' : 'lounge visit') +
      ' · ' + money(offer.price)) + '</button></div></article>';
  }
  const carouselIndex = kind => kind === 'challenge' ? 'challengeIndex' : 'offerIndex';
  function updateCarousel(kind) {
    const index = state[carouselIndex(kind)];
    $(kind + '-count').textContent = '0' + (index + 1) + ' / 03';
    document.querySelectorAll('#' + kind + '-dots button').forEach((button, i) => button.setAttribute('aria-current', String(index === i)));
    document.querySelectorAll('[data-carousel="' + kind + '"] > button').forEach(button => {
      button.disabled = Number(button.dataset.direction) < 0 ? index === 0 : index === 2;
    });
  }
  function moveCarousel(kind, index, instant = false) {
    state[carouselIndex(kind)] = Math.max(0, Math.min(2, index));
    updateCarousel(kind);
    const viewport = $(kind + '-carousel'), cards = $(kind + '-track').children;
    if (!viewport.clientWidth) return;
    const left = cards[state[carouselIndex(kind)]].offsetLeft - cards[0].offsetLeft;
    viewport.scrollTo({ left, behavior: instant || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }
  function renderCustomerView() {
    const showDetail = detailOpen && state.channel === 'mobile';
    $('customer-header').hidden = showDetail;
    $('home-view').hidden = showDetail || state.page !== 'home';
    $('rewards-view').hidden = showDetail || state.page !== 'rewards';
    $('customer-footer').hidden = showDetail;
    $('phone-detail-view').hidden = !showDetail;
  }
  function render() {
    document.body.dataset.channel = state.channel;
    document.body.dataset.page = state.page;
    document.body.classList.toggle('clean', state.clean);
    document.documentElement.toggleAttribute('data-aep-theme', state.theme === 'dark');
    if (state.theme === 'dark') document.documentElement.setAttribute('data-aep-theme', 'dark');
    renderCustomerView();
    $('theme').setAttribute('aria-pressed', String(state.theme === 'dark'));
    $('theme').textContent = state.theme === 'dark' ? 'Light mode' : 'Dark mode';
    $('clean-view').setAttribute('aria-checked', String(state.clean));
    $('clean-view').title = state.clean ? 'Show recording controls' : 'Hide recording controls';
    document.querySelectorAll('button[data-channel]').forEach(button =>
      button.setAttribute('aria-pressed', String(button.dataset.channel === state.channel)));
    document.querySelectorAll('nav button[data-page]').forEach(button => {
      if (button.dataset.page === state.page) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    $('challenge-track').innerHTML = challenges.map(challengeMarkup).join('');
    $('offer-track').innerHTML = offers.map(offerMarkup).join('');
    for (const kind of ['challenge', 'offer']) {
      const items = kind === 'challenge' ? challenges : offers;
      $(kind + '-dots').innerHTML = items.map((item, index) =>
        '<button type="button" data-index="' + index + '" data-kind="' + kind +
        '" aria-label="Show ' + (kind === 'challenge' ? 'challenge' : 'offer') + ' ' + (index + 1) +
        '" aria-controls="' + kind + '-carousel"></button>').join('');
      updateCarousel(kind);
      requestAnimationFrame(() => moveCarousel(kind, state[carouselIndex(kind)], true));
    }
    const completed = progress(challenges[0]).complete;
    $('achievement').hidden = !completed;
    const pending = challenges.reduce((sum, challenge) => sum + (progress(challenge).complete ? challenge.reward : 0), 0);
    $('pending-summary').textContent = pending ? number(pending) + ' bonus Avios pending (simulated)' : 'Your next reward starts here.';
    $('offer-subtitle').textContent = state.joined.includes('extras') && !completed ?
      'Your next extra could complete your £50 challenge.' : 'A little more comfort. A little more you.';
    $('challenge-subtitle').textContent = completed ? 'A goal achieved. Where will you go next?' :
      state.joined.length ? 'Your next reward is a little closer.' : 'Three ways to make more of your journey.';
    document.querySelector('[data-step="booked"]').classList.add('is-done');
    document.querySelector('[data-step="joined"]').classList.toggle('is-done', state.joined.includes('extras'));
    document.querySelector('[data-step="complete"]').classList.toggle('is-done', completed);
    $('receipts-section').hidden = !state.purchases.length;
    $('receipts').innerHTML = state.purchases.map((purchase, index) => {
      const offer = offers.find(item => item.id === purchase.offerId);
      return '<div class="receipt-row"><div>' + offer.short + '<small>Demo receipt DEMO-' + String(index + 1).padStart(3, '0') +
        ' · no payment taken</small></div><strong>' + money(offer.price) + '</strong></div>';
    }).join('');
  }
  function showPage(page) {
    closeDetail(false);
    state.page = page;
    save(); render();
    $('customer-scroll').scrollTop = 0;
    if (page === 'rewards') $('rewards-title').focus({ preventScroll: true });
  }
  function openDetail(markup, focusKey) {
    if (!detailOpen) {
      detailFocus = { element: document.activeElement, selector: focusKey };
      detailScrollTop = $('customer-scroll').scrollTop;
    }
    detailOpen = true;
    const body = $('dialog-body');
    (state.channel === 'mobile' ? $('phone-detail-view') : $('web-detail-mount')).appendChild(body);
    body.innerHTML = markup;
    renderCustomerView();
    if (state.channel === 'mobile') {
      $('back-detail').setAttribute('aria-label', state.page === 'home' ? 'Back to your journey' : 'Back to rewards');
      $('customer-scroll').scrollTop = 0;
      $('dialog-title').tabIndex = -1;
      $('dialog-title').focus({ preventScroll: true });
    } else {
      if (!$('detail-dialog').open) $('detail-dialog').showModal();
      $('detail-dialog').scrollTop = 0;
    }
  }
  function closeDetail(restoreFocus = true) {
    if (!detailOpen) return;
    detailOpen = false;
    if ($('detail-dialog').open) $('detail-dialog').close();
    renderCustomerView();
    if (restoreFocus && detailFocus) {
      if (state.channel === 'mobile') $('customer-scroll').scrollTop = detailScrollTop;
      const original = detailFocus.element;
      const target = original && original.isConnected && original.getClientRects().length ? original :
        [...document.querySelectorAll(detailFocus.selector)].find(element => element.getClientRects().length);
      target?.focus({ preventScroll: true });
    }
    detailFocus = null;
    $('dialog-body').replaceChildren();
  }
  function challengeDetail(id) {
    const challenge = challenges.find(item => item.id === id);
    const joined = state.joined.includes(id), { complete } = progress(challenge);
    openDetail('<img class="dialog-photo" src="assets/' + challenge.image + '" alt="' + challenge.alt +
      '"><div class="dialog-content"><p class="eyebrow">' + (complete ? 'YOUR ACHIEVEMENT' : joined ? 'YOUR CHALLENGE' : 'CHOSEN FOR YOU') +
      '</p><h2 id="dialog-title">' + (complete ? 'Challenge completed' : challenge.name) + '</h2><p>' + challenge.description +
      '</p>' + (joined ? progressMarkup(challenge) : '') + '<div class="reward-line">' + number(challenge.reward) +
      ' bonus Avios' + (complete ? ' pending (simulated)' : '') + '</div><ul>' + challenge.rules.map(rule => '<li>' + rule + '</li>').join('') +
      '</ul><p class="fine-print">Illustrative campaign, not an available Qatar promotion. No live enrolment or reward issuance.</p>' +
      (!joined ? '<button class="primary-button" type="button" data-join="' + id + '">Join challenge</button>' :
        '<button class="primary-button" type="button" data-action="' + (id === 'return' ? 'back-rewards' : 'extras') + '">' +
        (id === 'return' ? 'Back to your rewards' : complete ? 'Explore more flight extras' : 'Enhance your flight') + '</button>') +
      '</div>', '[data-challenge="' + id + '"]');
  }
  function join(id) {
    if (state.joined.includes(id)) return;
    state.joined.push(id);
    save(); render();
    challengeDetail(id);
    announce('You joined the challenge in this local simulation.');
  }
  function productDetail(id) {
    const offer = offers.find(item => item.id === id), purchased = state.purchases.find(p => p.offerId === id);
    if (purchased) return receiptDetail(purchased);
    const contribution = !offer.eligible ? 'This lounge visit does not qualify for the flight-extras challenges.' :
      state.joined.includes('extras') ? money(offer.price) + ' counts towards your joined £50 flight-extras challenge.' :
        'You have not joined the £50 challenge. This purchase will not count unless you join before confirming.';
    openDetail('<img class="dialog-photo" src="assets/' + offer.image + '" alt="' + offer.alt +
      '"><div class="dialog-content"><p class="eyebrow">YOUR JOURNEY, YOUR WAY</p><h2 id="dialog-title">' + offer.short +
      '</h2><p>' + offer.detail + '</p><div class="order-summary"><div><span>Traveller</span><strong>Alex Morgan</strong></div>' +
      '<div><span>Booking</span><strong>DEMOQR · LHR–DOH</strong></div><div><span>' + offer.short + '</span><strong>' +
      money(offer.price) + '</strong></div><div><span>Demo total</span><strong>' + money(offer.price) + '</strong></div></div><p>' +
      contribution + '</p><p class="fine-print">' + offer.note + ' No payment details, seat reservation or real transaction.</p>' +
      '<button class="primary-button" type="button" data-buy="' + id + '">Confirm demo purchase · ' + money(offer.price) + '</button>' +
      (offer.eligible && !state.joined.includes('extras') ? '<button class="text-button" type="button" data-challenge="extras">View the £50 challenge first</button>' : '') +
      '</div>', '[data-offer="' + id + '"]');
  }
  function purchase(id) {
    // Capture participation at checkout; later enrolment must never credit an earlier purchase.
    const existing = state.purchases.find(item => item.offerId === id);
    if (existing) return receiptDetail(existing);
    const purchase = { offerId: id, challengeIds: [...state.joined] };
    const wasComplete = progress(challenges[0]).complete;
    state.purchases.push(purchase);
    save(); render();
    receiptDetail(purchase);
    if (!wasComplete && progress(challenges[0]).complete) $('achievement').classList.add('reveal');
    announce('Demo purchase confirmed. No payment taken.');
  }
  function receiptDetail(purchase) {
    const offer = offers.find(item => item.id === purchase.offerId);
    const complete = progress(challenges[0]).complete;
    const contributed = purchase.challengeIds.includes('extras') && offer.eligible;
    const outcome = contributed ? complete ? 'Challenge completed — 1,000 bonus Avios pending (simulated).' :
      money(progress(challenges[0]).value) + ' of £50. Your next eligible extra can bring the reward closer.' :
      'This purchase did not contribute to the £50 challenge. Only eligible extras bought after joining count.';
    openDetail('<div class="dialog-content"><span class="receipt-seal" aria-hidden="true">&#10003;</span><p class="eyebrow">YOUR DEMO RECEIPT</p>' +
      '<h2 id="dialog-title">A little more to look forward to.</h2><p>' + offer.short + ' added to your illustrative journey.</p>' +
      '<div class="order-summary"><div><span>' + offer.short + '</span><strong>' + money(offer.price) +
      '</strong></div><div><span>Receipt</span><strong>DEMO-' + String(state.purchases.indexOf(purchase) + 1).padStart(3, '0') +
      '</strong></div><div><span>Actual payment</span><strong>£0 · simulation only</strong></div></div><p>' + outcome +
      '</p><p class="fine-print">No real purchase, fulfilment or Avios credit. Your illustrative 12,450 Avios balance is unchanged.</p>' +
      '<button class="primary-button" type="button" data-action="' + (complete ? 'achievement' : 'back-rewards') + '">' +
      (complete ? 'View your achievement' : 'Back to your rewards') + '</button></div>', '[data-offer="' + offer.id + '"]');
  }
  function tripDetail() {
    openDetail('<img class="dialog-photo" src="assets/qatar-aircraft.jpg" alt="Qatar Airways A350"><div class="dialog-content">' +
      '<p class="eyebrow">YOUR UPCOMING JOURNEY</p><h2 id="dialog-title">London to Doha</h2><p>18 December · Economy · Alex Morgan</p>' +
      '<div class="order-summary"><div><span>Booking</span><strong>DEMOQR</strong></div><div><span>Flight</span><strong>LHR → DOH · non-stop</strong></div>' +
      '<div><span>Journey extras</span><strong>' + state.purchases.length + ' demo add-ons</strong></div></div>' +
      '<p>Make yourself comfortable and discover the rewards chosen for your next journey.</p><p class="fine-print">Fictional booking, not a ticket. No live flight or seat availability.</p>' +
      '<button class="primary-button" type="button" data-action="extras">Explore flight extras</button></div>', '[data-trip]');
  }
  function returnToRewards(target) {
    closeDetail(false);
    showPage('rewards');
    requestAnimationFrame(() => {
      const element = $(target);
      element.scrollIntoView({ block: 'start', behavior: 'instant' });
      if (target === 'achievement') $('achievement-title').focus({ preventScroll: true });
      else if (target === 'offer-carousel') element.focus({ preventScroll: true });
    });
  }
  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    if (button.dataset.channel) {
      if (state.channel !== button.dataset.channel) closeDetail(false);
      state.channel = button.dataset.channel; save(); render();
    } else if (button.dataset.page) showPage(button.dataset.page);
    else if (button.hasAttribute('data-trip')) { closeDetail(false); tripDetail(); }
    else if (button.dataset.challenge) challengeDetail(button.dataset.challenge);
    else if (button.dataset.join) join(button.dataset.join);
    else if (button.dataset.offer) productDetail(button.dataset.offer);
    else if (button.dataset.buy) {
      button.disabled = true;
      purchase(button.dataset.buy);
    } else if (button.dataset.kind) {
      moveCarousel(button.dataset.kind, Number(button.dataset.index)); save();
    } else if (button.dataset.direction) {
      const kind = button.closest('[data-carousel]').dataset.carousel;
      moveCarousel(kind, state[carouselIndex(kind)] + Number(button.dataset.direction)); save();
    } else if (button.dataset.action) {
      returnToRewards(button.dataset.action === 'achievement' ? 'achievement' :
        button.dataset.action === 'extras' ? 'offer-carousel' : 'rewards-title');
    } else if (button.id === 'close-dialog' || button.id === 'back-detail') closeDetail();
    else if (button.id === 'theme') { state.theme = state.theme === 'dark' ? 'light' : 'dark'; save(); render(); }
    else if (button.id === 'clean-view') { state.clean = !state.clean; $('presenter-notes').hidden = true; save(); render(); }
    else if (button.id === 'reset') {
      closeDetail(false);
      state = initial();
      $('storage-warning').hidden = true;
      $('presenter-notes').hidden = true;
      $('notes-toggle').setAttribute('aria-expanded', 'false');
      $('achievement').classList.remove('reveal');
      save(); render(); $('customer-scroll').scrollTop = 0;
      announce('Demo reset. Alex has booked a flight and has not joined a challenge.');
    } else if (button.id === 'notes-toggle' || button.hasAttribute('data-credits')) {
      if (button.hasAttribute('data-credits')) { state.clean = false; save(); render(); }
      const open = button.hasAttribute('data-credits') || $('presenter-notes').hidden;
      $('presenter-notes').hidden = !open;
      $('notes-toggle').setAttribute('aria-expanded', String(open));
      if (open) $('presenter-notes').scrollIntoView({ block: 'start' });
    }
  });
  $('detail-dialog').addEventListener('click', event => {
    if (event.target !== $('detail-dialog')) return;
    const rect = event.target.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeDetail();
  });
  $('detail-dialog').addEventListener('cancel', event => {
    event.preventDefault();
    closeDetail();
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !detailOpen || state.channel !== 'mobile') return;
    event.preventDefault();
    closeDetail();
  });
  for (const kind of ['challenge', 'offer']) {
    const viewport = $(kind + '-carousel');
    let timer, drag = null, suppressClick = false;
    viewport.addEventListener('dragstart', event => event.preventDefault());
    const nearest = () => {
      const cards = $(kind + '-track').children;
      const step = cards[1].offsetLeft - cards[0].offsetLeft;
      return step ? Math.max(0, Math.min(2, Math.round(viewport.scrollLeft / step))) : 0;
    };
    const settle = () => {
      if (!viewport.clientWidth || drag) return;
      state[carouselIndex(kind)] = nearest();
      updateCarousel(kind); save();
    };
    viewport.addEventListener('scroll', () => { clearTimeout(timer); timer = setTimeout(settle, 120); }, { passive: true });
    viewport.addEventListener('scrollend', settle);
    viewport.addEventListener('keydown', event => {
      if (event.target !== viewport || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      moveCarousel(kind, event.key === 'Home' ? 0 : event.key === 'End' ? 2 :
        state[carouselIndex(kind)] + (event.key === 'ArrowRight' ? 1 : -1)); save();
    });
    viewport.addEventListener('focusin', event => {
      const card = event.target.closest('article');
      if (card) moveCarousel(kind, [...$(kind + '-track').children].indexOf(card), true);
    });
    viewport.addEventListener('pointerdown', event => {
      if (event.pointerType !== 'mouse' || event.button !== 0 || event.target.closest('button, a')) return;
      drag = { id: event.pointerId, start: event.clientX, scroll: viewport.scrollLeft };
      suppressClick = false;
    });
    viewport.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId) return;
      const distance = event.clientX - drag.start;
      if (Math.abs(distance) > 5) { suppressClick = true; viewport.setPointerCapture(event.pointerId); viewport.style.scrollSnapType = 'none'; }
      if (suppressClick) { event.preventDefault(); viewport.scrollLeft = drag.scroll - distance; }
    });
    const endDrag = event => {
      if (!drag || drag.id !== event.pointerId) return;
      drag = null; viewport.style.scrollSnapType = '';
      moveCarousel(kind, nearest()); settle();
      setTimeout(() => { suppressClick = false; }, 0);
    };
    viewport.addEventListener('pointerup', endDrag);
    viewport.addEventListener('pointercancel', endDrag);
    viewport.addEventListener('lostpointercapture', endDrag);
    viewport.addEventListener('click', event => {
      if (suppressClick) { event.preventDefault(); event.stopPropagation(); }
    }, true);
    new ResizeObserver(() => moveCarousel(kind, state[carouselIndex(kind)], true)).observe(viewport);
  }
  function reportImageError(image) {
    $('asset-warning').hidden = false;
    if (image.id === 'customer-logo') {
      image.hidden = true;
      $('brand-fallback').hidden = false;
      $('asset-warning').textContent = 'The shared customer logo could not be loaded. Check your connection before recording.';
    } else {
      $('asset-warning').textContent = 'A bundled photograph is missing or unreadable. Copy the complete assets folder alongside index.html before recording.';
    }
  }
  document.addEventListener('error', event => {
    if (event.target.tagName === 'IMG') reportImageError(event.target);
  }, true);
  const logo = $('customer-logo');
  if (logo.complete && !logo.naturalWidth) reportImageError(logo);
  render();
})();
