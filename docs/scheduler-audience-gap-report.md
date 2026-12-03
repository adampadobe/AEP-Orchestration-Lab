# Daily demo-profile scheduler: audience gap report

**Evidence snapshot:** 3 December 2026, sandbox `apalmer`. This is a read-only
assessment of live scheduler diagnostics and audience metadata, plus the
checked-in generators and mappings. It did not run the scheduler, create
profiles, change AEP assets, or alter Snowflake data.

## Executive finding

The primary gap is behavioral coverage, not just profile volume. The scheduler
diagnostic recorded 29 profile attempts on 2 December and 33 on 3 December.
Those are source-generation observations, not AEP arrival counts: all inspected
slots reported `ingestion: pending`. A source commit is not proof of AEP
dataset, Profile, REL, or audience membership.

Several generators create the positive behavior that corresponding audiences
are meant to distinguish from its absence. Before this branch's Travel changes,
every scheduled Travel profile received a booking; every Retail profile still
receives orders and browsing, and every Media profile receives viewing events.
Scheduled event times were recent for five industries, but Travel used
historical booking timestamps. This branch now makes scheduled Travel activity
recent and adds deterministic website behavior cohorts, including identities
that browse, search, or abandon without a booking. These are source-generation
changes only; they do not prove AEP delivery or audience membership.

## Scheduler and live evidence

| Observation | Evidence and interpretation |
|---|---|
| Scheduler enabled in `Asia/Riyadh`, Sunday–Friday, 08:00–18:00; daily cap 50 | From the live scheduler diagnostic and the fixed schedule configuration in `functions/profileSeedScheduleService.js`. |
| 29 profiles on 2 Dec; 33 on 3 Dec | The diagnostic showed attempts and source commits. These counts do not establish AEP storage. |
| All inspected slots had `ingestion: pending`; dispatcher was not blocked and the breaker was closed | There was no reported dispatcher stop, but downstream arrival remains unverified. The diagnostic's `observedAt` appeared several minutes ahead of the session clock; treat its timestamp as a freshness anomaly, not as evidence of delivery. |
| Travel source-to-AEP spot check | One Travel source ECID matched an AEP Profile with generic and Travel profile blocks. The observed activity was a `purchase.completed` dated 29 Nov, not proof that the 3 Dec source event arrived. One identity is not population-wide parity evidence. |
| Live audience inventory | Audience-list results in `apalmer` were published `REAL_TIME_CUSTOMER_PROFILE` segment definitions. The list returns names, descriptions, lifecycle, and evaluation mode, but not segment predicates or their field paths. |

## Audience coverage by industry

The audience examples below are representative names/descriptions from the live
inventory. Generator observations describe Snowflake source rows; they do not
prove that those rows map to an audience's XDM predicate or have arrived in AEP.

| Industry | Audience intent observed | Current generated behavior and gap |
|---|---|---|
| **Travel** | `Travel | Behaviour - Flight Searched - Last 24h`; `Travel | Behaviour - Searched, No Booking - 7 Days`; destination audiences for browsing without a flight search; `Travel | Behaviour - Flight Abandoned - Last 24h`; `Travel | Flight - Booked` | Scheduled Travel now assigns each identity deterministically to destination-browse, flight-search-only, booking-abandoned, or booking-completed behavior. Website events are written to the existing `AGENTIC_TRAVEL_EVENT_WEBSITE` source table; only completed-booking identities receive a reservation, booking event, and upcoming-trip fields. Event timestamps are recent. The inventory does not expose segment predicates, so these source event names and fields are candidates for the intended audiences, not verified audience-rule parity. |
| **FSI** | `Application Started - Last 24h`, `Application Not Completed - 7 Days`, `Salary Credited - Last 30 Days`, and renewal/advisory audiences | The generator produces recent digital activity and application stage rows. Each generated application includes `started`, intermediate stages, and a terminal `completed`, `declined`, or `withdrawn` stage; only some profiles have a non-completed outcome. Salary transaction rows and upcoming renewal/profile attributes exist. Exact audience-path parity is unverified. The Profile Viewer FSI persona (`industryFsi.*`, shared `person.birthDate`) and the Snowflake FSI generator are distinct contracts and must not be treated as interchangeable. |
| **Retail** | `Browsed, No Order - 7 Days`, recent browsing, service/complaint, returns, and dormant or lapsed-customer audiences | Every generated Retail profile gets 5–25 orders and 20–60 browse events. This supports active purchase/browse signals but cannot represent a browsed-without-order profile if the audience uses these generated events. The service generator includes `CSAT_SCORE` (1–5), so a claim that source generation has no CSAT is not correct; whether it reaches the audience's expected XDM field remains unverified. |
| **Telecom** | Recent roaming, pending payment, network/service issues, contract renewal, and churn-risk audiences | Recent generation emits 50–150 usage rows, a billing row, 2–10 service rows, 3–15 network rows, and device enrichment. It supplies positive event candidates, but every generated profile has recent activity, so it cannot serve as a genuinely dormant cohort. The profile includes contract dates and churn risk. |
| **Media** | `Not Watched - 14 Days`, recent viewing/download, billing issue, and live-sports-without-package audiences | Every profile receives 20–80 viewing rows plus engagement and download rows; billing is also generated. This makes the no-viewing audience incompatible with the generated event mix when it relies on viewing events. `LIVESPORTSPACKAGE` exists as a profile field, but exact audience mapping and cohort proportions are not verified. |
| **Sports** | `Not Attended - 6 Months`, recent attendance/engagement, merchandise purchase, and fan/betting cohorts | Every profile receives 2–12 attendance rows, 2–8 merchandise rows, and 5–30 engagement rows. Recent scheduled timestamps make these profiles active, conflicting with a no-recent-attendance cohort when membership uses those events. Betting rows are conditional on `BETSREGULARLY`; the default Snowflake persona does not opt into betting. |

## Cross-cutting data and verification gaps

1. **Audience rules are not available from the inventory result.** Names and
   descriptions indicate intended behaviors, not authoritative predicates.
   Obtain the reviewed segment definitions or rule-field crosswalk before
   claiming exact path parity. The current evidence cannot establish whether a
   segment reads a profile attribute, event field, or both.
2. **Recent source rows do not prove ingestion.** Every inspected scheduler slot
   was still pending ingestion. Verify the exact saved identity through the
   existing source/REL and AEP Profile adapters, then verify dataset-level
   storage separately. Profile readback alone is not complete event or
   audience verification.
3. **Travel website infrastructure is only partially verified end to end.**
   The scheduled writer and source inspection now include the existing website
   table, and the AEP flow binding already exists. The live mapping, dataset
   storage, Profile event storage, and segment membership still need separate
   verification. A no-booking identity is expected to have no booking-table or
   reservation row; source inspection can therefore show that optional table
   as waiting rather than verified.
4. **Date types need a live mapping check, not a blind DDL edit.** Non-travel
   profile/event schema builders default many date-named fields (including
   `DATEOFBIRTH`, `CONTRACTENDDATE`, and `LASTVIEWEDDATE`) to Snowflake
   `VARCHAR`; values are emitted as date strings. The XDM manifest represents
   XDM dates as strings with `format: date` and `meta:xdmType: date`, so string
   storage alone does not prove an XDM defect. Inspect live source column types,
   mappings, and stored values before proposing a migration.
5. **The requested scale exceeds the current hard cap.** Twenty profiles per
   industry means about 120 profiles/day across six industries, versus the
   configured cap of 50. Do not raise the cap without explicit policy,
   throughput, cost, and ingestion-capacity review.

## Recommended changes

### Applied in this branch

Scheduled generation now requests `eventTimeMode: 'recent'` for all industries,
including Travel. For Travel only, the scheduler also opts into four stable,
hash-assigned journey cohorts (approximately 25% each over a large population):

- Destination-page browsing, with no flight-search or booking event.
- Flight search, with no booking event.
- Search → selection → booking start → `flight.abandoned`, with no booking
  event, reservation, flight segments, passengers, ancillaries, or upcoming-trip
  profile values.
- Search → selection → booking start followed by the existing
  `purchase.completed` booking and relational records.

The website rows use the existing `AGENTIC_TRAVEL_EVENT_WEBSITE` schema and
include profile identities, a shared session ID, funnel steps, and timestamps
inside the six-hour recent window. The Snowflake source readiness/inspection
scope now includes this table. Other industries and non-scheduled Travel
generation retain their prior behavior. No audience definitions, AEP assets,
live data, or deployment were changed.

### Remaining work

1. Produce an approved audience-to-data contract: exact segment rule path,
   source table/field, expected event time window, positive and negative test
   identities, and expected membership. Include separate source, REL, AEP
   dataset, AEP Profile, and segment-evaluation checks.
2. Reconcile non-travel date-column definitions using live Snowflake metadata
   and ingestion mappings before any schema change. Existing tables may already
   have the current `VARCHAR` types; an application-only type change would not
   migrate them.
3. Treat 20 profiles per industry as a capacity proposal (120/day), not a
   scheduler setting change. If the cap remains 50, an even allocation can
   cover at most 8 per industry per day (48 total), leaving two slots for
   balancing or retries only if policy permits.

## Acceptance checks for a future cohort implementation

- For Travel, assert each deterministic journey cohort writes its expected
  website steps, and that non-booking cohorts write no reservation, booking
  event, or upcoming-trip profile values.
- For each scheduled identity, verify one matching Snowflake CRM row and the
  expected REL joins by EMAIL, ECID, CRMID, and recipient key.
- Verify generated event timestamps fall inside the exact audience window and
  no future timestamps occur.
- Track the exact AEP flow/batch and confirm stored dataset rows and Profile
  event/profile fields by both Email and ECID. Do not treat source commit,
  flow health, or inlet acceptance as storage proof.
- Evaluate the approved segment definitions and record expected versus actual
  membership for each positive and negative test identity.
- Keep scheduler generation, audience/schema edits, and any production
  deployment as separately reviewed actions; this report did not perform them.

## Files and evidence sources

- `functions/profileSeedScheduleService.js` and
  `functions/test/profileSeedSchedule.test.cjs` — schedule timing and test.
- `functions/snowflakeRelationalGenerator.js`,
  `functions/snowflakeSeedStore.js`, and
  `functions/test/snowflakeRelationalGenerator.test.cjs` — Travel journey
  cohorts, transactional writes, and focused coverage.
- `functions/snowflakeDataGeneratorService.js` and
  `functions/myDataFlowsSnowflake.js` — scheduler option forwarding, source
  readiness, and identity-scoped verification.
- `functions/snowflakeIndustryEventGenerator.js`,
  `functions/snowflakeIndustryEventGenerator.js`, and
  `functions/snowflakeIndustryProfileGenerator.js` — generated travel and
  industry source behavior.
- `functions/snowflakeIndustryEventRegistry.js`,
  `functions/snowflakeTelecomProfileSchema.js`, and
  `functions/snowflakeMediaProfileSchema.js` — source columns and generated
  type declarations.
- `functions/myDataFlowsSnowflake.js`,
  `functions/myDataFlowsRegistry.js`, and
  `functions/snowflakeTravelTableDefinitions.json` — inspection scope and
  existing Travel flow/table wiring.
- Live read-only scheduler diagnostics and audience inventory in sandbox
  `apalmer`, observed 3 December 2026.
