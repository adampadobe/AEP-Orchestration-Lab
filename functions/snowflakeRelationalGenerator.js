'use strict';

const { createHash } = require('crypto');
const { RECENT_EVENT_WINDOW_MS, resolveEventTimeMode } = require('./snowflakeEventTimeMode');

const TRAVEL_PRODUCT_CATALOG = Object.freeze([
  { product_code: 'SEAT_STD', product_name: 'Standard seat selection', category: 'seat', cabin_eligibility: 'all', price_from: 12 },
  { product_code: 'SEAT_WINDOW', product_name: 'Window seat selection', category: 'seat', cabin_eligibility: 'all', price_from: 18 },
  { product_code: 'SEAT_XL', product_name: 'Extra-legroom seat', category: 'seat', cabin_eligibility: 'all', price_from: 35 },
  { product_code: 'UPG_PREM_ECON', product_name: 'Premium economy upgrade', category: 'upgrade', cabin_eligibility: 'economy', price_from: 180 },
  { product_code: 'UPG_BUSINESS', product_name: 'Business class upgrade', category: 'upgrade', cabin_eligibility: 'economy,premium_economy', price_from: 650 },
  { product_code: 'BAG_23KG', product_name: '23 kg checked bag', category: 'bag', cabin_eligibility: 'all', price_from: 35 },
  { product_code: 'LOUNGE', product_name: 'Airport lounge access', category: 'lounge', cabin_eligibility: 'all', price_from: 45 },
  { product_code: 'FASTTRACK', product_name: 'Fast track security', category: 'fast_track', cabin_eligibility: 'all', price_from: 15 },
].map((product) => Object.freeze({ ...product, currency: 'GBP' })));

const HERO_PROFILE_NAMES = Object.freeze([
  ['Amelia', 'Clarke'],
  ['Oliver', 'Bennett'],
  ['Sofia', 'Patel'],
  ['Noah', 'Williams'],
  ['Isabella', 'Morgan'],
  ['Ethan', 'Shah'],
  ['Grace', 'Turner'],
  ['Leo', 'Campbell'],
  ['Maya', 'Roberts'],
  ['Freddie', 'Walker'],
]);

const ROUTES = Object.freeze([
  { origin: 'LHR', destination: 'CDG', city: 'Paris', country: 'France' },
  { origin: 'LGW', destination: 'BCN', city: 'Barcelona', country: 'Spain' },
  { origin: 'MAN', destination: 'AMS', city: 'Amsterdam', country: 'Netherlands' },
  { origin: 'LHR', destination: 'JFK', city: 'New York', country: 'United States' },
  { origin: 'EDI', destination: 'MAD', city: 'Madrid', country: 'Spain' },
]);

const WEBSITE_DESTINATIONS = Object.freeze([
  { origin: 'LHR', destination: 'WAW', city: 'Warsaw', country: 'Poland' },
  { origin: 'LHR', destination: 'JFK', city: 'New York', country: 'United States' },
  { origin: 'LHR', destination: 'CDG', city: 'Paris', country: 'France' },
  { origin: 'MAN', destination: 'AMS', city: 'Amsterdam', country: 'Netherlands' },
  { origin: 'LHR', destination: 'PRG', city: 'Prague', country: 'Czechia' },
  { origin: 'LHR', destination: 'DXB', city: 'Dubai', country: 'United Arab Emirates' },
  { origin: 'LHR', destination: 'LAX', city: 'Los Angeles', country: 'United States' },
  { origin: 'MAN', destination: 'LHR', city: 'London', country: 'United Kingdom' },
  { origin: 'LGW', destination: 'CUN', city: 'Cancun', country: 'Mexico' },
  { origin: 'LGW', destination: 'MBJ', city: 'Montego Bay', country: 'Jamaica' },
  { origin: 'LHR', destination: 'HND', city: 'Tokyo', country: 'Japan' },
  { origin: 'LHR', destination: 'DEL', city: 'Delhi', country: 'India' },
  { origin: 'LGW', destination: 'BCN', city: 'Barcelona', country: 'Spain' },
  { origin: 'EDI', destination: 'MAD', city: 'Madrid', country: 'Spain' },
]);

const TRAVEL_JOURNEY_COHORTS = Object.freeze([
  'destination_browse',
  'flight_search',
  'booking_abandoned',
  'booking_completed',
]);

function hashNumber(seed) {
  return createHash('sha256').update(String(seed)).digest().readUInt32BE(0);
}

function dateAt(asOfDate, offsetDays) {
  const date = new Date(`${asOfDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date;
}

function ymd(date) {
  return date.toISOString().slice(0, 10);
}

function timeAt(date, hour) {
  const value = new Date(date);
  value.setUTCHours(hour, 0, 0, 0);
  return value.toISOString();
}

function withMetadata(row, industry, runStamp, testProfile) {
  return {
    ...row,
    INDUSTRY: industry,
    VERSION_TS: runStamp,
    _RECORDCREATEDTIMESTAMP: runStamp,
    _RECORDUPDATEDTIMESTAMP: runStamp,
    TESTPROFILE: testProfile !== false,
  };
}

function chooseScenario(index) {
  return ['seat_not_selected', 'seat_not_selected', 'seat_not_selected', 'seat_not_selected',
    'seat_not_selected', 'seat_not_selected', 'seat_bought_in_journey', 'seat_bought_in_journey',
    'upgraded_cabin', 'disrupted'][index % 10];
}

function buildWebsiteJourneyEvents({
  recipientId, identity, route, journeyCohort, now, runStamp, departureUtc, returnDate,
  passengerCount, cabin, flightNumber, fare,
}) {
  const stepsByCohort = {
    destination_browse: [
      { eventType: 'destination.viewed', pageName: `Destination: ${route.country}`, pageType: 'destination',
        pagePath: `/destinations/${route.country.toLowerCase().replaceAll(' ', '-')}`, action: 'view',
        element: null, funnelStep: 'destination_view' },
    ],
    flight_search: [
      { eventType: 'flight.search', pageName: 'Flight search results', pageType: 'search_results',
        pagePath: '/flights/search', action: 'search', element: 'search_flights',
        funnelStep: 'flight_search' },
    ],
    booking_abandoned: [
      { eventType: 'flight.search', pageName: 'Flight search results', pageType: 'search_results',
        pagePath: '/flights/search', action: 'search', element: 'search_flights',
        funnelStep: 'flight_search' },
      { eventType: 'flight.selected', pageName: `Flight details: ${route.city}`, pageType: 'flight_selection',
        pagePath: '/flights/select', action: 'select', element: 'flight_result',
        funnelStep: 'flight_selection' },
      { eventType: 'flight.booking_started', pageName: 'Passenger details', pageType: 'booking',
        pagePath: '/flights/passenger-details', action: 'continue', element: 'continue_booking',
        funnelStep: 'booking_started' },
      { eventType: 'flight.abandoned', pageName: 'Passenger details', pageType: 'booking',
        pagePath: '/flights/passenger-details', action: 'abandon', element: 'close_booking',
        funnelStep: 'booking_abandoned' },
    ],
    booking_completed: [
      { eventType: 'flight.search', pageName: 'Flight search results', pageType: 'search_results',
        pagePath: '/flights/search', action: 'search', element: 'search_flights',
        funnelStep: 'flight_search' },
      { eventType: 'flight.selected', pageName: `Flight details: ${route.city}`, pageType: 'flight_selection',
        pagePath: '/flights/select', action: 'select', element: 'flight_result',
        funnelStep: 'flight_selection' },
      { eventType: 'flight.booking_started', pageName: 'Passenger details', pageType: 'booking',
        pagePath: '/flights/passenger-details', action: 'continue', element: 'continue_booking',
        funnelStep: 'booking_started' },
    ],
  };
  const steps = stepsByCohort[journeyCohort];
  if (!steps) throw new Error(`Unsupported Travel journey cohort "${journeyCohort}"`);

  const firstAgeMs = 5 * 60_000 + hashNumber(`${recipientId}:website-time`) % (2 * 60 * 60_000);
  const journeyStart = now.getTime() - firstAgeMs;
  const bookingDate = journeyCohort === 'booking_completed'
    ? new Date(journeyStart + steps.length * 60_000)
    : null;
  const completionStatus = journeyCohort === 'booking_completed' ? 'completed'
    : journeyCohort === 'booking_abandoned' ? 'abandoned' : 'in_progress';
  return {
    bookingDate,
    events: steps.map((step, index) => {
      const timestamp = new Date(journeyStart + index * 60_000);
      const selected = step.funnelStep === 'flight_selection' || step.funnelStep === 'booking_started';
      const finalAbandonment = step.eventType === 'flight.abandoned';
      return {
        ...identity,
        _ID: `${recipientId}-WEB-${String(index + 1).padStart(3, '0')}`,
        TIMESTAMP: timestamp.toISOString(),
        EVENTTYPE: step.eventType,
        PAGEURL: `https://www.ba.com${step.pagePath}`,
        PAGENAME: step.pageName,
        PAGETYPE: step.pageType,
        REFERRER: index ? `https://www.ba.com${steps[index - 1].pagePath}` : 'https://www.ba.com/',
        SEARCHTERM: journeyCohort === 'destination_browse' ? null : `flights to ${route.city}`,
        ORIGINAIRPORT: journeyCohort === 'destination_browse' ? null : route.origin,
        DESTINATIONAIRPORT: journeyCohort === 'destination_browse' ? null : route.destination,
        DEPARTUREDATE: departureUtc.slice(0, 10),
        RETURNDATE: returnDate ? ymd(returnDate) : null,
        PASSENGERCOUNT: passengerCount,
        CABINCLASS: cabin,
        RESULTSCOUNT: journeyCohort === 'destination_browse' ? null : 50 + hashNumber(`${recipientId}:results`) % 151,
        FLIGHTNUMBER: selected ? flightNumber : null,
        FLIGHTORIGIN: selected ? route.origin : null,
        FLIGHTDESTINATION: selected ? route.destination : null,
        FLIGHTDEPARTURETIME: selected ? departureUtc : null,
        FLIGHTPRICE: selected ? fare : null,
        FLIGHTCURRENCY: selected ? 'GBP' : null,
        ACTION: step.action,
        ELEMENTCLICKED: step.element,
        TIMEONPAGE: 20 + hashNumber(`${recipientId}:page-time:${index}`) % 241,
        SESSIONID: `${recipientId}-WEB-SESSION`,
        DEVICETYPE: hashNumber(`${recipientId}:device`) % 2 ? 'desktop' : 'mobile',
        BROWSER: hashNumber(`${recipientId}:browser`) % 2 ? 'Chrome' : 'Safari',
        OPERATINGSYSTEM: hashNumber(`${recipientId}:os`) % 2 ? 'Windows' : 'iOS',
        _RECORDCREATEDTIMESTAMP: runStamp,
        FUNNEL_NAME: 'flight_booking',
        FUNNEL_STEP: step.funnelStep,
        FUNNEL_STEP_NUMBER: index + 1,
        FUNNEL_COMPLETION_STATUS: finalAbandonment ? 'abandoned' : completionStatus,
        CHANNEL: 'web',
      };
    }),
  };
}

function chooseOutboundOffset(index, hero) {
  if (hero) return 170;
  const bucket = index % 10;
  const span = bucket < 7 ? 51 : 101;
  const start = bucket < 7 ? 150 : 20;
  return start + (hashNumber(`departure:${index}`) % span);
}

function generateTravelRelationalRecords({
  recipient,
  profile,
  index,
  asOfDate,
  runStamp = new Date().toISOString().replace('T', ' ').replace('Z', ''),
  hero = false,
  samplingMode,
  eventTimeMode,
  travelJourneyMode,
} = {}) {
  if (!recipient || !recipient.recipientId) throw new Error('recipient is required');
  if (!profile || !profile.CRMID || !profile.ECID) throw new Error('profile CRMID and ECID are required');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(asOfDate || ''))) {
    throw new Error('asOfDate must use YYYY-MM-DD');
  }

  const recipientId = recipient.recipientId;
  const recent = resolveEventTimeMode({ eventTimeMode }) === 'recent';
  const now = new Date(runStamp.includes('T') ? runStamp : runStamp.replace(' ', 'T') + 'Z');
  if (!Number.isFinite(now.getTime())) throw new Error('runStamp must be a valid timestamp');
  const ongoing = samplingMode === 'ongoing' && !hero;
  const scenario = hero ? 'seat_not_selected'
    : chooseScenario(ongoing ? hashNumber(`${recipientId}:scenario`) : Number(index) || 0);
  const route = ROUTES[hashNumber(`${recipientId}:route`) % ROUTES.length];
  const journeyCohort = travelJourneyMode === 'audience'
    ? TRAVEL_JOURNEY_COHORTS[hashNumber(`${recipientId}:website-cohort`) % TRAVEL_JOURNEY_COHORTS.length]
    : null;
  if (travelJourneyMode != null && travelJourneyMode !== 'audience') {
    throw new Error('travelJourneyMode must be audience when provided');
  }
  if (journeyCohort && !recent) {
    throw new Error('Travel audience journeys require eventTimeMode recent');
  }
  const outboundOffset = ongoing
    ? scenario === 'disrupted' ? 0 : 1 + hashNumber(`${recipientId}:departure`) % 90
    : chooseOutboundOffset(Number(index) || 0, hero);
  const depart = dateAt(asOfDate, outboundOffset);
  const departureUtc = timeAt(depart, 9);
  const arrivalUtc = new Date(
    new Date(departureUtc).getTime() + (2 + (hashNumber(`${recipientId}:duration`) % 9)) * 3600000,
  ).toISOString();
  const websiteRoute = journeyCohort && journeyCohort !== 'booking_completed'
    ? WEBSITE_DESTINATIONS[hashNumber(`${recipientId}:website-destination`) % WEBSITE_DESTINATIONS.length]
    : route;
  const returnTrip = hashNumber(`${recipientId}:trip-type`) % 4 !== 0;
  const returnDate = returnTrip ? dateAt(asOfDate, outboundOffset + 7) : null;
  const journey = journeyCohort ? buildWebsiteJourneyEvents({
    recipientId,
    identity: {
      CRMID: profile.CRMID,
      ECID: profile.ECID,
      EMAIL: profile.EMAIL,
      EMAILIDSHA256: profile.EMAILIDSHA256,
      GAID: profile.GAID,
      LOYALTYID: profile.LOYALTYID,
      PASSPORTID: profile.PASSPORTID,
      PHONENUMBER: profile.PHONENUMBER,
      PUSHTOKENS: profile.PUSHTOKENS,
      STACKCHATID: profile.STACKCHATID,
    },
    route: websiteRoute, journeyCohort, now, runStamp, departureUtc, returnDate,
    passengerCount: 1 + hashNumber(`${recipientId}:companions`) % 3,
    cabin: 'economy',
    flightNumber: `BA${100 + (hashNumber(`${recipientId}:flight`) % 900)}`,
    fare: 420 + (hashNumber(`${recipientId}:fare`) % 160000) / 100,
  }) : { bookingDate: null, events: [] };
  const bookingDate = journey.bookingDate || (recent
    ? new Date(now.getTime() - 60_000 - hashNumber(`${recipientId}:booking`) % (RECENT_EVENT_WINDOW_MS - 60_000))
    : dateAt(asOfDate, -(ongoing ? 1 : 0) - (hashNumber(`${recipientId}:booking`) % 31)));
  const hasBooking = !journeyCohort || journeyCohort === 'booking_completed';
  const reservationId = `${recipientId}-RES-001`;
  const pnrLocator = hashNumber(`${recipientId}:pnr`).toString(36).toUpperCase().padStart(6, '0').slice(-6);
  const cabin = scenario === 'upgraded_cabin' ? 'business' : 'economy';
  const flightNumber = `BA${100 + (hashNumber(`${recipientId}:flight`) % 900)}`;
  const testProfile = profile.TESTPROFILE !== false;
  const reservation = withMetadata({
    reservation_id: reservationId,
    recipient_id: recipientId,
    pnr_locator: pnrLocator,
    booking_date: ymd(bookingDate),
    booking_channel: ['web', 'mobile_app', 'travel_agent'][hashNumber(`${recipientId}:channel`) % 3],
    trip_type: returnTrip ? 'return' : 'one_way',
    total_fare: 420 + (hashNumber(`${recipientId}:fare`) % 160000) / 100,
    currency: 'GBP',
    status: 'confirmed',
    scenario,
  }, 'travel', runStamp, testProfile);

  const outbound = {
    segment_id: `${reservationId}-SEG-001`,
    reservation_id: reservationId,
    recipient_id: recipientId,
    flight_number: flightNumber,
    origin: route.origin,
    destination: route.destination,
    departure_utc: departureUtc,
    arrival_utc: arrivalUtc,
    booked_cabin: cabin,
    fare_class: cabin === 'business' ? 'J' : 'Y',
    aircraft_type: 'Boeing 787-9',
    segment_status: scenario === 'disrupted' ? 'delayed' : 'scheduled',
    delay_minutes: scenario === 'disrupted' ? 75 : 0,
    gate: scenario === 'disrupted' ? 'B24' : 'A12',
  };
  const segments = [withMetadata(outbound, 'travel', runStamp, testProfile)];
  if (returnTrip) {
    const returnArrival = new Date(returnDate.getTime() + 3 * 3600000);
    segments.push(withMetadata({
      segment_id: `${reservationId}-SEG-002`,
      reservation_id: reservationId,
      recipient_id: recipientId,
      flight_number: `BA${100 + (hashNumber(`${recipientId}:return-flight`) % 900)}`,
      origin: route.destination,
      destination: route.origin,
      departure_utc: timeAt(returnDate, 15),
      arrival_utc: timeAt(returnArrival, 18),
      booked_cabin: cabin,
      fare_class: cabin === 'business' ? 'J' : 'Y',
      aircraft_type: 'Airbus A350-900',
      segment_status: 'scheduled',
      delay_minutes: 0,
      gate: 'C18',
    }, 'travel', runStamp, testProfile));
  }

  const passengers = [withMetadata({
    passenger_id: `${reservationId}-PAX-001`,
    reservation_id: reservationId,
    recipient_id: recipientId,
    first_name: profile.FIRSTNAME || '',
    last_name: profile.LASTNAME || '',
    passenger_type: 'adult',
    is_lead: true,
  }, 'travel', runStamp, testProfile)];
  const companionCount = hashNumber(`${recipientId}:companions`) % 3;
  for (let passengerIndex = 0; passengerIndex < companionCount; passengerIndex += 1) {
    passengers.push(withMetadata({
      passenger_id: `${reservationId}-PAX-${String(passengerIndex + 2).padStart(3, '0')}`,
      reservation_id: reservationId,
      recipient_id: null,
      first_name: `Companion${passengerIndex + 1}`,
      last_name: profile.LASTNAME || '',
      passenger_type: 'adult',
      is_lead: false,
    }, 'travel', runStamp, testProfile));
  }

  const ancillaries = [];
  if (scenario === 'seat_bought_in_journey') {
    const elapsedBookingDays = Math.floor((new Date(`${asOfDate}T00:00:00.000Z`) - bookingDate) / 86400000);
    const purchasedAt = recent
      ? new Date(bookingDate.getTime() + 30_000)
      : new Date(bookingDate.getTime() + Math.min(30, elapsedBookingDays) * 86400000);
    ancillaries.push(withMetadata({
      ancillary_id: `${outbound.segment_id}-ANC-001`,
      segment_id: outbound.segment_id,
      passenger_id: passengers[0].passenger_id,
      recipient_id: recipientId,
      product_code: 'SEAT_WINDOW',
      seat_number: '18A',
      amount: 18,
      currency: 'GBP',
      purchase_channel: 'mobile_app',
      purchased_at: purchasedAt.toISOString(),
    }, 'travel', runStamp, testProfile));
  } else if (scenario === 'upgraded_cabin') {
    ancillaries.push(withMetadata({
      ancillary_id: `${outbound.segment_id}-ANC-001`,
      segment_id: outbound.segment_id,
      passenger_id: passengers[0].passenger_id,
      recipient_id: recipientId,
      product_code: 'UPG_BUSINESS',
      seat_number: null,
      amount: 650,
      currency: 'GBP',
      purchase_channel: 'web',
      purchased_at: recent ? new Date(bookingDate.getTime() + 30_000).toISOString() : ymd(bookingDate),
    }, 'travel', runStamp, testProfile));
  }

  const identity = {
    CRMID: profile.CRMID,
    ECID: profile.ECID,
    EMAIL: profile.EMAIL,
    EMAILIDSHA256: profile.EMAILIDSHA256,
    GAID: profile.GAID,
    LOYALTYID: profile.LOYALTYID,
    PASSPORTID: profile.PASSPORTID,
    PHONENUMBER: profile.PHONENUMBER,
    PUSHTOKENS: profile.PUSHTOKENS,
    STACKCHATID: profile.STACKCHATID,
  };
  const bookingEvent = {
    ...identity,
    _ID: `${reservationId}-EVENT`,
    TIMESTAMP: recent ? bookingDate.toISOString() : timeAt(bookingDate, 12),
    EVENTTYPE: 'purchase.completed',
    PNR: pnrLocator,
    BOOKINGSTATUS: 'confirmed',
    BOOKINGDATE: ymd(bookingDate),
    BOOKINGCHANNEL: reservation.booking_channel,
    TRIPTYPE: reservation.trip_type,
    OUTBOUNDFLIGHTNUMBER: outbound.flight_number,
    OUTBOUNDORIGIN: outbound.origin,
    OUTBOUNDDESTINATION: outbound.destination,
    OUTBOUNDDEPARTUREDATE: outbound.departure_utc,
    OUTBOUNDARRIVALDATE: outbound.arrival_utc,
    OUTBOUNDCABINCLASS: outbound.booked_cabin,
    RETURNFLIGHTNUMBER: returnTrip ? segments[1].flight_number : null,
    RETURNORIGIN: returnTrip ? segments[1].origin : null,
    RETURNDESTINATION: returnTrip ? segments[1].destination : null,
    RETURNDEPARTUREDATE: returnTrip ? segments[1].departure_utc : null,
    RETURNARRIVALDATE: returnTrip ? segments[1].arrival_utc : null,
    RETURNCABINCLASS: returnTrip ? segments[1].booked_cabin : null,
    TOTALPASSENGERS: passengers.length,
    ADULTCOUNT: passengers.length,
    CHILDCOUNT: 0,
    INFANTCOUNT: 0,
    TOTALPRICE: reservation.total_fare,
    BASEFARE: reservation.total_fare - 60,
    TAXES: 50,
    FEES: 10,
    CURRENCY: 'GBP',
    SEATSELECTION: scenario === 'seat_bought_in_journey',
    CHANNEL: reservation.booking_channel,
    _RECORDCREATEDTIMESTAMP: runStamp,
  };
  const disruptionEvents = scenario === 'disrupted' ? [{
    ...identity,
    _ID: `D-${createHash('sha256').update(`${outbound.segment_id}:disruption`).digest('hex').slice(0, 32)}`,
    TIMESTAMP: runStamp,
    EVENTTYPE: 'flight.disrupted',
    SEGMENT_ID: outbound.segment_id,
    DISRUPTION_TYPE: 'delay',
    DISRUPTION_SEVERITY: 'moderate',
    ORIGINAL_DEPARTURE_TIME: outbound.departure_utc,
    NEW_DEPARTURE_TIME: ongoing
      ? new Date(Date.parse(departureUtc) + outbound.delay_minutes * 60_000).toISOString()
      : timeAt(depart, 10),
    DELAY_MINUTES: outbound.delay_minutes,
    DISRUPTION_REASON: 'operational',
    NOTIFICATION_METHOD: 'push',
    FLIGHT_NUMBER: outbound.flight_number,
    AIRLINE: 'British Airways',
    ORIGIN_AIRPORT: outbound.origin,
    DESTINATION_AIRPORT: outbound.destination,
    ORIGINAL_GATE: 'A12',
    NEW_GATE: outbound.gate,
    CHANNEL: 'mobile_app',
    _RECORDCREATEDTIMESTAMP: runStamp,
  }] : [];

  return {
    scenario,
    journeyCohort,
    reservation: hasBooking ? reservation : null,
    segments: hasBooking ? segments : [],
    passengers: hasBooking ? passengers : [],
    ancillaries: hasBooking ? ancillaries : [],
    bookingEvent: hasBooking ? bookingEvent : null,
    disruptionEvents: hasBooking ? disruptionEvents : [],
    websiteEvents: journey.events,
    catalog: TRAVEL_PRODUCT_CATALOG.map((product) => withMetadata({
      ...product,
      price_from: product.price_from,
    }, 'travel', runStamp, true)),
    upcomingTripDate: journeyCohort && journeyCohort !== 'booking_completed' ? null : ymd(depart),
    upcomingDestination: journeyCohort && journeyCohort !== 'booking_completed' ? null : route.city,
  };
}

module.exports = {
  HERO_PROFILE_NAMES,
  TRAVEL_PRODUCT_CATALOG,
  generateTravelRelationalRecords,
};
