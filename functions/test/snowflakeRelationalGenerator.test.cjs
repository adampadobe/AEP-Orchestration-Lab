'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createRecipient } = require('../snowflakeRecipientFactory');
const { generateTravelRelationalRecords } = require('../snowflakeRelationalGenerator');

function generate(index, hero = false, options = {}) {
  const crmId = `CRM${1000 + index}`;
  const recipient = createRecipient({
    industry: 'travel',
    crmId,
    email: `traveler${index}@example.com`,
    hero,
  });
  const profile = {
    CRMID: crmId,
    ECID: `ecid-${index}`,
    EMAIL: `traveler${index}@example.com`,
    EMAILIDSHA256: `hash-${index}`,
    FIRSTNAME: hero ? 'Amelia' : `Traveler${index}`,
    LASTNAME: 'Demo',
    TESTPROFILE: true,
  };
  return generateTravelRelationalRecords({
    recipient,
    profile,
    index,
    hero,
    asOfDate: '2026-10-15',
    runStamp: '2026-10-15 00:00:00.000',
    ...options,
  });
}

describe('snowflakeRelationalGenerator travel model', () => {
  it('recent booking time and related REL dates agree across midnight without changing historical mode', () => {
    const runStamp = '2026-11-15T00:00:01.000Z';
    for (let index = 0; index < 20; index++) {
      const profile = { CRMID: `CRM${index}`, ECID: `ecid-${index}`, EMAIL: 'offline@example.test' };
      const recipient = createRecipient({ industry: 'travel', crmId: profile.CRMID, email: profile.EMAIL });
      const input = { recipient, profile, index, asOfDate: '2026-11-15', runStamp };
      const recent = generateTravelRelationalRecords({ ...input, eventTimeMode: 'recent' });
      const age = Date.parse(runStamp) - Date.parse(recent.bookingEvent.TIMESTAMP);
      assert.ok(age >= 0 && age <= 6 * 3600_000);
      assert.equal(recent.bookingEvent.BOOKINGDATE, recent.bookingEvent.TIMESTAMP.slice(0, 10));
      assert.equal(recent.reservation.booking_date, recent.bookingEvent.BOOKINGDATE);
      for (const ancillary of recent.ancillaries) {
        assert.ok(Date.parse(ancillary.purchased_at) >= Date.parse(recent.bookingEvent.TIMESTAMP));
        assert.ok(Date.parse(ancillary.purchased_at) <= Date.parse(runStamp));
      }
      for (const event of recent.disruptionEvents) {
        assert.ok(Date.parse(event.TIMESTAMP) <= Date.parse(runStamp));
      }
      assert.deepEqual(generateTravelRelationalRecords(input),
        generateTravelRelationalRecords({ ...input, eventTimeMode: 'historical' }));
    }
  });

  it('uses stable parent and ordinal child keys for idempotent merges', () => {
    const first = generate(1);
    const again = generate(1);
    assert.deepEqual(first, again);
    assert.equal(first.reservation.reservation_id, `${first.reservation.recipient_id}-RES-001`);
    assert.equal(first.segments[0].segment_id, `${first.reservation.reservation_id}-SEG-001`);
    assert.equal(first.passengers[0].passenger_id, `${first.reservation.reservation_id}-PAX-001`);
  });

  it('keeps booking events aligned with relational booking and flight data', () => {
    const records = generate(2);
    const outbound = records.segments[0];
    assert.deepEqual(records.websiteEvents, []);
    assert.equal(records.bookingEvent.PNR, records.reservation.pnr_locator);
    assert.equal(records.bookingEvent.OUTBOUNDFLIGHTNUMBER, outbound.flight_number);
    assert.equal(records.bookingEvent.OUTBOUNDDEPARTUREDATE, outbound.departure_utc);
    assert.equal(records.upcomingTripDate, outbound.departure_utc.slice(0, 10));
  });

  it('assigns a real segment key to every disruption event', () => {
    const disrupted = Array.from({ length: 10 }, (_, index) => generate(index))
      .find(({ scenario }) => scenario === 'disrupted');
    assert.ok(disrupted);
    assert.ok(disrupted.segments.some((segment) => segment.segment_id === disrupted.disruptionEvents[0].SEGMENT_ID));
  });

  it('uses a Boolean booking seat flag and keeps the seat number on the ancillary purchase', () => {
    for (let index = 0; index < 10; index += 1) {
      const records = generate(index);
      const seatPurchases = records.ancillaries.filter(({ product_code }) => product_code.startsWith('SEAT'));
      assert.equal(records.bookingEvent.SEATSELECTION, seatPurchases.length > 0, records.scenario);
      for (const purchase of seatPurchases) {
        assert.equal(purchase.seat_number, '18A');
        assert.equal(purchase.recipient_id, records.reservation.recipient_id);
        assert.equal(purchase.segment_id, records.segments[0].segment_id);
        assert.equal(purchase.passenger_id, records.passengers[0].passenger_id);
      }
    }
  });

  it('guarantees hero trip, tier, seat, consent, and scenario requirements', () => {
    const recipient = createRecipient({ industry: 'travel', crmId: 'CRM1001', hero: true });
    const records = generateTravelRelationalRecords({
      recipient,
      profile: { CRMID: 'CRM1001', ECID: 'ecid-hero', FIRSTNAME: 'Amelia', LASTNAME: 'Clarke', TESTPROFILE: true },
      index: 0,
      hero: true,
      asOfDate: '2026-10-15',
      runStamp: '2026-10-15 00:00:00.000',
    });
    assert.equal(recipient.consentWhatsapp, 'y');
    assert.equal(records.scenario, 'seat_not_selected');
    assert.equal(records.reservation.scenario, 'seat_not_selected');
    assert.equal(records.upcomingTripDate, '2027-04-03');
    assert.equal(records.ancillaries.some(({ product_code }) => product_code.startsWith('SEAT')), false);
  });

  it('maintains the required 60/20/10/10 scenario proportions over ten records', () => {
    const scenarios = Array.from({ length: 10 }, (_, index) => generate(index).scenario);
    assert.deepEqual(
      scenarios.reduce((counts, scenario) => ({ ...counts, [scenario]: (counts[scenario] || 0) + 1 }), {}),
      { seat_not_selected: 6, seat_bought_in_journey: 2, upgraded_cabin: 1, disrupted: 1 },
    );
  });

  it('ongoing small batches vary scenarios by identity, not batch index, with coherent near-term dates', () => {
    const scenarios = new Set();
    for (let index = 0; index < 100; index++) {
      const recipient = createRecipient({ industry: 'travel', crmId: `CRM${index}`, ecid: String(index).padStart(38, '0') });
      const input = {
        recipient, profile: { CRMID: `CRM${index}`, ECID: String(index).padStart(38, '0'), TESTPROFILE: true },
        index: 0, samplingMode: 'ongoing', asOfDate: '2026-11-11', runStamp: '2026-11-11T05:00:00Z',
      };
      const trip = generateTravelRelationalRecords(input);
      assert.deepEqual(trip, generateTravelRelationalRecords(input));
      scenarios.add(trip.scenario);
      const departure = Date.parse(trip.segments[0].departure_utc);
      const days = (departure - Date.parse('2026-11-11T00:00:00Z')) / 86400000;
      assert.ok(days >= 0 && days < 91);
      assert.ok(Date.parse(trip.bookingEvent.TIMESTAMP) < Date.parse(input.runStamp));
      for (const ancillary of trip.ancillaries) {
        assert.ok(Date.parse(ancillary.purchased_at) <= Date.parse(input.runStamp));
        assert.ok(Date.parse(ancillary.purchased_at) >= Date.parse(trip.reservation.booking_date));
      }
      if (trip.segments.length > 1) assert.ok(Date.parse(trip.segments[1].departure_utc) > departure);
      if (trip.disruptionEvents.length) {
        const event = trip.disruptionEvents[0];
        assert.equal(Date.parse(event.NEW_DEPARTURE_TIME) - Date.parse(event.ORIGINAL_DEPARTURE_TIME), 75 * 60_000);
        assert.equal(trip.upcomingTripDate, input.asOfDate);
      }
    }
    assert.equal(scenarios.size, 4);
  });

  it('creates deterministic, mutually exclusive Travel website behavior cohorts for scheduled seeds', () => {
    const records = Array.from({ length: 100 }, (_, index) => {
      const crmId = `CRM${index}`;
      const ecid = String(index).padStart(38, '0');
      const recipient = createRecipient({ industry: 'travel', crmId, ecid, email: `travel${index}@example.test` });
      const input = {
        recipient,
        profile: { CRMID: crmId, ECID: ecid, EMAIL: `travel${index}@example.test`, TESTPROFILE: true },
        index: 0,
        asOfDate: '2026-11-11',
        runStamp: '2026-11-11T05:00:00Z',
        samplingMode: 'ongoing',
        eventTimeMode: 'recent',
        travelJourneyMode: 'audience',
      };
      return { trip: generateTravelRelationalRecords(input), profile: input.profile };
    });
    const cohorts = new Set(records.map(({ trip }) => trip.journeyCohort));
    assert.deepEqual(cohorts, new Set([
      'destination_browse', 'flight_search', 'booking_abandoned', 'booking_completed',
    ]));

    for (const { trip, profile } of records) {
      assert.ok(trip.websiteEvents.length);
      assert.ok(trip.websiteEvents.every((event) => event.ECID === profile.ECID
        && event.CRMID === profile.CRMID && event.EMAIL === profile.EMAIL));
      assert.ok(trip.websiteEvents.every((event, index, events) => {
        const age = Date.parse('2026-11-11T05:00:00Z') - Date.parse(event.TIMESTAMP);
        return age >= 0 && age <= 6 * 3600_000
          && (index === 0 || Date.parse(event.TIMESTAMP) > Date.parse(events[index - 1].TIMESTAMP));
      }));
      if (trip.journeyCohort === 'booking_completed') {
        assert.ok(trip.reservation);
        assert.ok(trip.bookingEvent);
        assert.equal(trip.bookingEvent.EVENTTYPE, 'purchase.completed');
        assert.ok(Date.parse(trip.bookingEvent.TIMESTAMP) > Date.parse(trip.websiteEvents.at(-1).TIMESTAMP));
      } else {
        assert.equal(trip.reservation, null);
        assert.equal(trip.bookingEvent, null);
        assert.deepEqual(trip.segments, []);
        assert.deepEqual(trip.passengers, []);
        assert.deepEqual(trip.ancillaries, []);
        assert.deepEqual(trip.disruptionEvents, []);
        assert.equal(trip.upcomingTripDate, null);
        assert.equal(trip.upcomingDestination, null);
      }
      if (trip.journeyCohort === 'destination_browse') {
        assert.deepEqual(trip.websiteEvents.map(({ EVENTTYPE }) => EVENTTYPE), ['destination.viewed']);
        assert.equal(trip.websiteEvents[0].SEARCHTERM, null);
        assert.equal(trip.websiteEvents[0].DESTINATIONAIRPORT, null);
      } else if (trip.journeyCohort === 'flight_search') {
        assert.deepEqual(trip.websiteEvents.map(({ EVENTTYPE }) => EVENTTYPE), ['flight.search']);
      } else if (trip.journeyCohort === 'booking_abandoned') {
        assert.deepEqual(trip.websiteEvents.map(({ EVENTTYPE }) => EVENTTYPE), [
          'flight.search', 'flight.selected', 'flight.booking_started', 'flight.abandoned',
        ]);
        assert.equal(trip.websiteEvents.at(-1).FUNNEL_COMPLETION_STATUS, 'abandoned');
      }
    }
  });
});
