const assert = require('node:assert/strict');
const { test } = require('node:test');
const model = require('../web/profile-viewer/lloyds-loyalty-model.js');

function lifecycleFixture(id, meta = {}, dates = {}) {
  return { id: 'proposition-' + id, scope: 'fixture-surface',
    scopeDetails: { rank: 1, activity: { id: 'journey-' + id }, characteristics: { eventToken: 'token-' + id } },
    items: [{ id, schema: 'https://ns.adobe.com/personalization/message/content-card',
      data: { content: { title: id, body: 'Real returned copy' }, meta, ...dates } }] };
}

test('lifecycle selects real stages per exact challenge/group without losing original attribution or inventory', () => {
  const packets = ['launch', 'inProgress', 'completion'].map(stage =>
    lifecycleFixture(stage, { challengeId: 'challenge-a', loyaltyStage: stage }));
  packets.push(lifecycleFixture('other', { challengeId: 'challenge-b' }),
    lifecycleFixture('different-journey', { challengeId: 'challenge-a', lifecycleGroup: 'separate-journey' }),
    lifecycleFixture('unmapped'));
  const candidates = model.selectCards(packets, 'fixture-surface');
  const selected = model.selectLifecycleCards(candidates);
  assert.equal(candidates.length, 6, 'Raw qualified candidates remain available to diagnostics');
  assert.deepEqual(selected.cards.map(card => card.item.id), ['completion', 'other', 'different-journey', 'unmapped']);
  assert.equal(selected.cards[0].proposition, packets[2]);
  assert.equal(selected.cards[0].item, packets[2].items[0]);
  assert.equal(selected.groups[0].reason, 'explicitStage');
  assert.equal(selected.groups[0].stage, 'completion');
  assert.equal(selected.groups[0].suppressedIds.length, 2);
  assert.equal(model.selectLifecycleCards(candidates.slice(0, 2)).cards[0].item.id, 'inProgress',
    'Missing Adobe completion content is never synthesized');
});

test('lifecycle uses SDK qualification/publication dates, not card copy or rank as a phase', () => {
  const older = lifecycleFixture('Congratulations', { challengeId: 'a', rank: 9 },
    { qualifiedDate: '2026-11-23T10:00:00Z', publishedDate: '2026-11-23T12:00:00Z' });
  const newer = lifecycleFixture('Sign up', { challengeId: 'a', rank: 1 },
    { qualifiedDate: '2026-11-23T11:00:00Z', publishedDate: '2026-11-23T09:00:00Z' });
  let result = model.selectLifecycleCards(model.selectCards([older, newer], 'fixture-surface'));
  assert.equal(result.cards[0].item.id, 'Sign up');
  assert.equal(result.groups[0].reason, 'qualifiedDate');
  assert.equal(result.groups[0].stage, null);
  older.items[0].data.qualifiedDate = newer.items[0].data.qualifiedDate;
  result = model.selectLifecycleCards(model.selectCards([older, newer], 'fixture-surface'));
  assert.equal(result.cards[0].item.id, 'Congratulations', 'Publication date breaks equal SDK qualification dates');
  assert.equal(result.groups[0].reason, 'publishedDate');
  delete older.items[0].data.qualifiedDate; delete newer.items[0].data.qualifiedDate;
  result = model.selectLifecycleCards(model.selectCards([older, newer], 'fixture-surface'));
  assert.equal(result.cards[0].item.id, 'Congratulations');
  assert.equal(result.groups[0].reason, 'publishedDate');
});

test('new observed delivery replaces an undated card and stays selected; initial ambiguity is explicit', () => {
  const older = lifecycleFixture('older', { challengeId: 'a', rank: 9, loyaltyStage: 'constructor' },
    { qualifiedDate: '', publishedDate: Infinity });
  const newer = lifecycleFixture('newer', { challengeId: 'a', rank: 1 });
  const initial = model.selectCards([older], 'fixture-surface');
  const candidates = model.selectCards([older, newer], 'fixture-surface');
  const ambiguous = model.selectLifecycleCards(candidates);
  assert.equal(ambiguous.groups[0].ambiguous, true);
  assert.equal(ambiguous.groups[0].stage, null);
  const updated = model.selectLifecycleCards(candidates, { candidates: initial, cards: initial });
  assert.equal(updated.cards[0].item.id, 'newer');
  assert.equal(updated.groups[0].reason, 'observedDelivery');
  const retained = model.selectLifecycleCards(candidates, { candidates, cards: updated.cards });
  assert.equal(retained.cards[0].item.id, 'newer');
  assert.equal(retained.groups[0].reason, 'retainedDelivery');
});

test('task progress uses reported goal type and actual zero counters, never historical completions', () => {
  const task = { variables: { goal: 3, type: 'quantity' }, accumulators: { qty: 0 }, taskCompletions: ['previous'] };
  assert.deepEqual(model.progress(task), { value: 0, goal: 3, key: 'qty' });
  assert.equal(model.progress({ ...task, variables: { goal: 3 } }), null);
  assert.equal(model.progress({ ...task, accumulators: {} }), null);
  assert.equal(model.progress({ ...task, accumulators: { qty: false } }), null);
  assert.equal(model.progress({ ...task, variables: { goal: 0, type: 'qty' } }), null);
  assert.equal(model.progress({ ...task, variables: { goal: '3', type: 'qty' } }), null);
  assert.deepEqual(model.progress({ variables: { goal: 100, type: 'spend' }, accumulators: { spend: 25, qty: 9 } }),
    { value: 25, goal: 100, key: 'spend' });
});

test('native Spend uses its class/definition and only an actual returned monetary accumulator', () => {
  const task = { taskType: 'purchase', taskClass: 'spend', variables: { spendMin: 50, include: { valuesSet: ['*'] } } };
  assert.equal(model.spendTask(task).goal, 50);
  assert.equal(model.spendTask(task).value, null);
  assert.equal(model.spendTask({ ...task, accumulators: { spend: 0, qty: 2 } }).value, 0);
  assert.equal(model.spendTask({ ...task, accumulators: { spend: 10 } }).value, 10);
  for (const spend of ['10', false, -1, Infinity]) {
    assert.equal(model.spendTask({ ...task, accumulators: { spend } }).value, null);
  }
  assert.equal(model.spendTask({ ...task, taskClass: 'purchase' }), null, 'A spendMin does not override an explicit non-Spend class');
  assert.equal(model.spendTask({ taskType: 'purchase' }), null, 'A purchase activity alone is not a Spend task');
  assert.equal(model.spendTask({ taskType: 'purchase', variables: { spendMin: 50 } }).goal, 50);
  assert.equal(model.spendTask({ taskType: 'purchase', accumulators: { spend: 20 } }, task).value, 20);
  assert.equal(model.spendTask({ taskType: 'purchase' }, { ...task, accumulators: { spend: 10 } }).value, null,
    'Definition or previous counters never substitute for returned member state');
  assert.equal(model.spendTask({ ...task, variables: { spendMin: '50' } }).goal, null);
  assert.equal(model.spendPurchaseSku(model.spendTask(task)), 'LOYALTY-SPEND-DEMO-10');
  assert.equal(model.spendPurchaseSku(model.spendTask({ ...task, variables: { spendMin: 50, singleTrans: true } })), null);
  assert.equal(model.spendPurchaseSku(model.spendTask({ ...task, variables: { spendMin: 50, currencyCode: 'EUR' } })), null);
  assert.equal(model.spendPurchaseSku(model.spendTask({ ...task, variables: { spendMin: 50,
    include: { valuesSet: ['EXCLUDED', 'ELIGIBLE'] }, exclude: { valuesSet: ['EXCLUDED'] } } })), 'ELIGIBLE');
  assert.equal(model.spendPurchaseSku(model.spendTask({ ...task, variables: { spendMin: 50,
    include: { values_csv: 'ELIGIBLE' }, exclude: { valuesSet: ['*'] } } })), null);
  assert.equal(model.spendPurchaseSku(model.spendTask({ ...task, variables: { spendMin: 50,
    include: { values_csv: ' BLOCKED, ELIGIBLE ' }, exclude: { valuesSet: [' BLOCKED '] } } })), 'ELIGIBLE');
  assert.equal(model.spendPurchaseSku(model.spendTask({ ...task, variables: { spendMin: 50,
    include: { valuesSet: ['A-SKU'] }, exclude: { valuesSet: ['A-*'] } } })), null,
    'Unsupported filter patterns cannot silently permit an excluded product');
});

test('challenge classification preserves explicit participation and rejects ambiguous or malformed state', () => {
  const response = { challengeList: [
    { challenge_id: 'joined-fixture', optedIn: true, tasks: [] },
    { challenge_id: 'available-fixture', optedIn: ' false ', tasks: [{ variables: { spendMin: 75 }, accumulators: { spend: 0 } }] },
    { challenge_id: 'unknown-fixture' },
  ] };
  const state = model.normaliseChallengeResponse(response), groups = model.classifyChallenges(state.challengeList);
  assert.deepEqual(groups.joinedChallenges.map(challenge => challenge.challenge_id), ['joined-fixture']);
  assert.deepEqual(groups.availableChallenges.map(challenge => challenge.challenge_id), ['available-fixture']);
  assert.deepEqual(groups.unknownChallenges.map(challenge => challenge.challenge_id), ['unknown-fixture']);
  assert.equal(state.challengeList[1].tasks[0].accumulators.spend, 0);
  assert.equal(state.challengeList[2].tasksReported, false);
  assert.equal(response.challengeList[1].optedIn, ' false ', 'Parsing does not mutate the Adobe response');
  for (const malformed of [{}, { challengeList: null }, { challengeList: [null] },
    { challengeList: [{ challenge_id: 'x', optedIn: 1 }] },
    { challengeList: [{ challenge_id: 'x', tasks: {} }] },
    { challengeList: [{ challenge_id: 'x', tasks: [null] }] },
    { challengeList: [{ challenge_id: 'x' }, { challenge_id: 'x' }] }]) {
    assert.throws(() => model.normaliseChallengeResponse(malformed), /Malformed/);
  }
  assert.deepEqual(model.classifyChallenges(model.normaliseChallengeResponse({ challengeList: [] }).challengeList),
    { joinedChallenges: [], availableChallenges: [], unknownChallenges: [] });
});

test('Spend presentation shares real zero, money and capped percentages without inferring completion', () => {
  const task = { taskClass: 'spend', variables: { spendMin: 50 } };
  for (const [value, percent, remaining] of [[0, 0, 50], [20, 40, 30], [30, 60, 20], [40, 80, 10], [60, 100, 0]]) {
    const display = model.spendPresentation(model.spendTask({ ...task, accumulators: { spend: value } }));
    assert.equal(display.summary, `£${value} spent · £${remaining} to go`);
    assert.equal(display.percent, percent);
    assert.equal(display.target, `${percent}% of spend target`);
    assert.equal(display.completed, undefined, 'Meeting the goal is never completion authority');
  }
  assert.equal(model.spendPresentation(model.spendTask(task)), null);
  assert.equal(model.spendPresentation(model.spendTask({ ...task, taskClass: 'purchase' })), null);
});

test('configured QAR Spend preserves explicit currencies and purchase constraints', () => {
  const task = { taskClass: 'spend', variables: { spendMin: 50 }, accumulators: { spend: 10 } };
  const spend = model.spendTask(task, undefined, 'QAR');
  assert.equal(spend.currency, 'QAR');
  assert.match(model.spendPresentation(spend).summary, /QAR/);
  assert.equal(model.spendPurchaseSku(spend, 'QAR', 10), 'LOYALTY-SPEND-DEMO-10');
  const gbp = model.spendTask({ ...task, variables: { ...task.variables, currencyCode: 'GBP' } }, undefined, 'QAR');
  assert.equal(gbp.currency, 'GBP');
  assert.equal(model.spendPurchaseSku(gbp, 'QAR', 10), null);
  assert.equal(model.spendPurchaseSku(model.spendTask({
    ...task, variables: { ...task.variables, singleTrans: true },
  }, undefined, 'QAR'), 'QAR', 10), null);
  const definition = { singleTrans: true, tasks: [{ variables: { spendMin: 50, singleTrans: false } }] };
  assert.equal(model.spendPurchaseSku(spend, 'QAR', 10, [{ optedIn: true }, definition]), null,
    'A challenge-level single transaction blocks a smaller cumulative purchase');
  assert.equal(model.spendPurchaseSku(spend, 'QAR', 50, [undefined, definition]), 'LOYALTY-SPEND-DEMO-10',
    'A single purchase covering the goal still satisfies the challenge restriction');
  assert.equal(model.spendPurchaseSku(spend, 'QAR', 10, [{ singleTrans: false }, { singleTrans: false }]),
    'LOYALTY-SPEND-DEMO-10');
});

test('available summaries describe arbitrary task goals without inferring currency or accumulated progress', () => {
  assert.equal(model.getChallengeSummary({ tasks: [{ variables: { spendMin: 75 } }] }), 'Qualifying spend target: 75');
  assert.equal(model.getChallengeSummary({ tasks: [{ variables: { spendMin: 80, currencyCode: 'EUR' }, accumulators: { spend: 20 } }] }),
    'Qualifying spend target: 80 EUR');
  assert.equal(model.getChallengeSummary({ tasks: [
    { variables: { qtyMin: 4 } }, { taskName: 'Visit a partner', variables: { customTarget: 9 } },
    { desc: 'An Adobe-authored goal', variables: { mystery: 1 } },
  ] }), '4 qualifying items; Visit a partner; An Adobe-authored goal');
  assert.equal(model.getChallengeSummary({}), '');
  assert.equal(model.getChallengeSummary({ tasks: [{ taskName: 'Visit a partner', variables: { goal: 3, type: 'customCounter' } }] }),
    'Visit a partner target: 3', 'Technical counter types stay in API details');
});

test('card selection is surface-exact, ranked, JSON-only and retains original proposition and item attribution', () => {
  const surface = 'web://example.invalid/rewards#ContentCardContainer';
  const proposition = (id, scope, rank, content = { title: { content: id } }) => ({
    id, scope, scopeDetails: { decisionProvider: 'CJM', rank }, items: [{
      id: 'item-' + id, itemSelection: { selectionDetail: { strategyID: 'strategy-' + id } },
      data: { rules: [{ consequences: [{ id: 'consequence-' + id, detail: { data: { contentType: 'application/json', content } } }] }] },
    }],
  });
  const low = proposition('low', surface, 1), high = proposition('high', surface, 2);
  const hero = proposition('hero', surface.replace('ContentCardContainer', 'hero-banner'), 999);
  const selected = model.selectCard([low, hero, high], surface);
  assert.equal(selected.proposition, high); assert.equal(selected.item, high.items[0]);
  assert.equal(selected.consequenceId, 'consequence-high');
  assert.equal(model.selectCard([hero], surface), null);
  high.items[0].data.rules[0].consequences[0].detail.data.meta = { rank: 0 };
  assert.equal(model.selectCard([low, high], surface).proposition, low);
  high.items[0].data.rules[0].consequences[0].detail.data.contentType = 'text/html';
  assert.equal(model.selectCard([high], surface), null);
  high.items[0].data.rules[0].consequences[0].detail.data.contentType = 'application/json';
  high.items[0].data.rules[0].consequences[0].detail.data.content = '{broken';
  assert.equal(model.selectCard([high], surface), null);
  high.items[0].data.rules[0].consequences[0].detail.data.content = {};
  assert.equal(model.selectCard([high], surface), null, 'Empty JSON must not become fabricated reward content');
});

test('content-card links refuse executable protocols', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,test', '', 'file:///tmp/test']) {
    assert.equal(model.safeUrl(url, 'https://example.invalid/rewards'), '');
  }
  assert.equal(model.safeUrl('#tasks', 'https://example.invalid/rewards'), 'https://example.invalid/rewards#tasks');
});

test('all content cards are ranked stably without merging proposition, item or consequence contexts', () => {
  const surface = 'web://example.invalid/rewards#ContentCardContainerLoyalty';
  const content = title => ({ contentType: 'application/json', content: { title: { content: title } } });
  const first = { id: 'first', scope: surface, scopeDetails: { rank: 1, correlationID: 'first-token' },
    items: [{ id: 'first-item', data: content('First') }] };
  const second = { id: 'second', scope: surface, scopeDetails: { rank: 2, correlationID: 'second-token' },
    items: [{ id: 'second-item', data: { rules: [{ consequences: [
      { id: 'second-a', detail: { data: content('Second A') } },
      { id: 'second-b', detail: { data: content('Second B') } },
    ] }] } }, { id: 'override-item', data: { ...content('Override'), meta: { rank: '3', challengeId: 'dynamic' } } }] };
  const unranked = { id: 'unranked', scope: surface, scopeDetails: {}, items: [
    { id: 'last-a', data: content('Last A') }, { id: 'last-b', data: content('Last B') },
  ] };
  const before = JSON.stringify([first, second, unranked]);
  const cards = model.selectCards([first, second, unranked, { ...second, scope: surface + '-other' }], surface);
  assert.deepEqual(cards.map(card => card.content.title.content), ['Override', 'Second A', 'Second B', 'First', 'Last A', 'Last B']);
  assert.equal(cards[1].proposition, second);
  assert.equal(cards[1].item, second.items[0]);
  assert.equal(cards[2].consequenceId, 'second-b');
  assert.equal(cards[0].meta, second.items[1].data.meta);
  assert.equal(model.selectCard([first, second, unranked], surface).consequenceId, cards[0].consequenceId);
  assert.equal(JSON.stringify([first, second, unranked]), before);
  assert.deepEqual(model.selectCards([], surface), []);
});

test('evaluated native journey cards retain their original item and exact surface', () => {
  const surface = 'web://example.invalid/rewards#ContentCardContainerLoyalty';
  const proposition = { id: 'journey', scope: surface, scopeDetails: { decisionProvider: 'CJM' },
    items: [{ id: 'card', schema: 'https://ns.adobe.com/personalization/message/content-card',
      data: { content: { title: 'Journey reward', body: 'Delivered card', imageUrl: 'https://example.invalid/reward.png',
        actionUrl: '#tasks' }, meta: { buttonLabel: 'View tasks' } } }] };
  const selected = model.selectCard([proposition], surface);
  assert.equal(selected.proposition, proposition);
  assert.equal(selected.item, proposition.items[0]);
  assert.equal(selected.content.title.content, 'Journey reward');
  assert.equal(selected.content.body.content, 'Delivered card');
  assert.equal(selected.content.image.url, 'https://example.invalid/reward.png');
  assert.equal(selected.content.buttons[0].text.content, 'View tasks');
  assert.equal(model.selectCard([proposition], surface.replace('Loyalty', 'Other')), null);
});

test('ruleset cards retain event-only buttons and the delivered challenge metadata', () => {
  const surface = 'web://example.invalid/rewards#ContentCardContainerLoyalty';
  const data = { contentType: 'application/json',
    content: { title: { content: 'Join a challenge' }, buttons: [{
      id: 'button-fixture', interactId: 'joinChallenge', actionUrl: '', text: { content: 'Join Challenge' },
    }] }, meta: { challengeId: 'dynamic-challenge-fixture' } };
  const proposition = { id: 'ruleset-fixture', scope: surface, scopeDetails: { decisionProvider: 'AJO' },
    items: [{ id: 'original-item', schema: 'https://ns.adobe.com/personalization/ruleset-item',
      data: { rules: [{ consequences: [{ id: 'card-consequence', detail: {
        schema: 'https://ns.adobe.com/personalization/message/content-card', data,
      } }] }] } }] };
  const card = model.selectCard([proposition], surface);
  assert.equal(card.meta, data.meta, 'Read challengeId from consequence data, not proposition/item IDs');
  assert.equal(card.content.buttons[0].interactId, 'joinChallenge');
  assert.equal(card.content.buttons[0].actionUrl, '', 'An event-only button must not require navigation');
  assert.equal(card.item, proposition.items[0], 'Preserve the original ruleset attribution');
  data.content = { title: 'Native title inside a raw ruleset', body: 'Native copy', actionUrl: '#tasks' };
  data.meta.buttonLabel = 'View tasks';
  const native = model.selectCard([proposition], surface);
  assert.equal(native.content.title.content, 'Native title inside a raw ruleset');
  assert.equal(native.content.buttons[0].text.content, 'View tasks');
});
