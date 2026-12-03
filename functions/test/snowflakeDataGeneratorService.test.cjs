'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { isCanonicalEcid } = require('../ecidGenerator');
const {
  generateBaseProfileRow,
  generateAgenticEmail,
  generateEcid,
  rowToObject,
  handleInsertProfileFromAep,
  handleGenerateIndustryProfiles,
  resolveDualLoadInsertSchema,
} = require('../snowflakeDataGeneratorService');
const { COLUMNS: TRAVEL_COLUMNS } = require('../snowflakeTravelProfileSchema');
const { scaleEmail } = require('../labProfileGenerationPrefsStore');
const { describeConnectError } = require('../snowflakeService');

const TRAVEL_CREATED_IDX = TRAVEL_COLUMNS.indexOf('_RECORDCREATEDTIMESTAMP');
const TRAVEL_UPDATED_IDX = TRAVEL_COLUMNS.indexOf('_RECORDUPDATEDTIMESTAMP');

function serviceWithConnection(rowsForSql = () => [], {
  allocator = true, baseEmail = 'demo@example.com', mobilePhone = '+441234567890',
  reservedMobilePhone = mobilePhone, failureStatementId = null,
} = {}) {
  const calls = [];
  const records = [];
  let destroyed = false;
  let emailCounter = 0;
  let crmSequence = 1000;
  const connection = {
    connect(callback) { callback(null); },
    destroy(callback) { destroyed = true; callback(); },
    execute(options) {
      calls.push(options);
      try {
        const rows = rowsForSql(options.sqlText);
        if (options.sqlText.startsWith('SELECT "INCREMENT"')) options.complete(null, null, allocator ? [{ INCREMENT: 1000 }] : []);
        else if (options.sqlText.endsWith('.NEXTVAL AS START_INDEX')) {
          options.complete(null, null, [{ START_INDEX: crmSequence }]);
          crmSequence += 1000;
        } else if (options.sqlText.startsWith('SELECT ECID, _RECORDCREATEDTIMESTAMP, _RECORDUPDATEDTIMESTAMP FROM')) {
          options.complete(null, null, options.binds.map((ecid) => ({
            ECID: ecid, _RECORDCREATEDTIMESTAMP: '2026-10-31T19:40:50.000Z',
            _RECORDUPDATEDTIMESTAMP: '2026-10-31T19:40:50.000Z',
          })));
        } else options.complete(null, null, rows);
      } catch (error) {
        options.complete(error, { getStatementId: () => failureStatementId });
      }
    },
  };
  const servicePath = require.resolve('../snowflakeDataGeneratorService');
  const originalRequire = createRequire(servicePath);
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(servicePath, 'utf8'), {
    module, process, Buffer, console,
    require(id) {
      if (id === './snowflakeSeedStore') {
        const seedStore = originalRequire(id);
        return { ...seedStore, buildSeedRecord(...args) {
          const record = seedStore.buildSeedRecord(...args);
          records.push(record);
          return record;
        } };
      }
      if (id === 'snowflake-sdk') return { createConnection: () => connection };
      if (id === './snowflakeConnectionStore') return {
        resolveConnection: async () => ({
          config: { database: 'DEMO_DB', schema: 'LAB', warehouse: 'DEMO_WH', authMethod: 'password' },
          credential: 'offline-test-only',
        }),
      };
      if (id === './labProfileGenerationPrefsStore') return {
        getPrefs: async () => ({ baseEmail, mobilePhone }),
        isValidEmail: (email) => !!email,
        reserveNextEmail: async () => ({ scaledEmail: `demo+${++emailCounter}@example.com` }),
        reserveEmails: async (_uid, _sandbox, count, options) => {
          assert.equal(options.expectedBaseEmail, baseEmail);
          const first = emailCounter + 1;
          const emails = Array.from({ length: count }, () => ({
            scaledEmail: `demo+${++emailCounter}@example.com`, counterN: emailCounter,
          }));
          return { emails, baseEmail, mobilePhone: reservedMobilePhone, counterN: first, nextCounterN: emailCounter + 1, counterDate: '20261016' };
        },
      };
      if (id === './myDataFlowsSnowflake') return {
        verifySeedReadiness: async (execute) => execute('SELECT READ_ONLY_READY'),
      };
      return originalRequire(id);
    },
  }, { filename: servicePath });
  return { service: module.exports, calls, records, isDestroyed: () => destroyed, reservedEmailCount: () => emailCounter };
}

describe('Snowflake seed API offline integration', () => {
  it('passes recent timing through every industry service and rejects invalid modes before reserving identities', async () => {
    for (const industry of ['travel', 'fsi', 'retail', 'telecom', 'media', 'sports']) {
      const fixture = serviceWithConnection();
      const result = await fixture.service.handleGenerateIndustryProfiles({
        labUser: 'offline', sandbox: 'apalmer', industry, count: 1, prepareTables: false,
        event_time_mode: 'recent',
      });
      assert.equal(result.ok, true, JSON.stringify(result.error));
      assert.equal(result.eventTimeMode, 'recent');
      const record = fixture.records[0];
      const events = industry === 'travel' ? [record.trip.bookingEvent]
        : Object.values(record.events.rowsByType).flat().filter((row) => row.TIMESTAMP);
      assert.ok(events.length, industry);
      for (const event of events) {
        const age = Date.parse(result.runStamp) - Date.parse(event.TIMESTAMP);
        assert.ok(age >= 0 && age <= 6 * 3600_000, `${industry}: ${event.TIMESTAMP}`);
        assert.equal(event.ECID, result.profiles[0].ecid);
      }
    }
    const invalid = serviceWithConnection();
    for (const mode of [{ eventTimeMode: null }, { eventTimeMode: 'future' },
      { eventTimeMode: 'recent', event_time_mode: 'historical' }]) {
      await assert.rejects(invalid.service.handleGenerateIndustryProfiles({
        labUser: 'offline', sandbox: 'apalmer', industry: 'fsi', ...mode,
      }), /eventTimeMode/);
    }
    assert.equal(invalid.reservedEmailCount(), 0);
    assert.equal(invalid.calls.length, 0);
  });

  it('ongoing mode uses the existing no-DDL writer, shared counter, static mobile and test identities', async () => {
    const f = serviceWithConnection();
    const result = await f.service.handleGenerateIndustryProfiles({
      labUser: 'offline', sandbox: 'apalmer', industry: 'travel', count: 3,
      prepareTables: false, samplingMode: 'ongoing', onPrepared: async (plan) => {
        assert.equal(plan.profiles.length, 3);
      },
    });
    assert.equal(result.ok, true, JSON.stringify(result.error));
    assert.equal(f.reservedEmailCount(), 3);
    assert.equal(result.rowcount, 3);
    assert.ok(result.profiles.every(({ columns, phoneNumber }) =>
      columns.TESTPROFILE === true && phoneNumber === '+441234567890'));
    assert.equal(f.calls.some(({ sqlText }) => /^(CREATE|ALTER TABLE|ALTER VIEW)/.test(sqlText)), false);
    await assert.rejects(f.service.handleGenerateIndustryProfiles({
      labUser: 'offline', sandbox: 'apalmer', industry: 'travel', samplingMode: 'unsupported',
    }), /Unsupported samplingMode/);
  });

  it('passes the scheduled Travel audience mode into the transactional seed and rejects unsafe combinations early', async () => {
    const fixture = serviceWithConnection();
    const result = await fixture.service.handleGenerateIndustryProfiles({
      labUser: 'offline', sandbox: 'apalmer', industry: 'travel', count: 1, prepareTables: false,
      eventTimeMode: 'recent', travelJourneyMode: 'audience',
    });
    assert.equal(result.ok, true, JSON.stringify(result.error));
    assert.equal(result.travelJourneyMode, 'audience');
    assert.ok(fixture.records[0].trip.websiteEvents.length);
    const invalid = serviceWithConnection();
    await assert.rejects(invalid.service.handleGenerateIndustryProfiles({
      labUser: 'offline', sandbox: 'apalmer', industry: 'retail', travelJourneyMode: 'audience',
    }), /travelJourneyMode audience requires industry travel and eventTimeMode recent/);
    await assert.rejects(invalid.service.handleGenerateIndustryProfiles({
      labUser: 'offline', sandbox: 'apalmer', industry: 'travel', eventTimeMode: 'historical',
      travelJourneyMode: 'audience',
    }), /travelJourneyMode audience requires industry travel and eventTimeMode recent/);
    assert.equal(invalid.reservedEmailCount(), 0);
    assert.equal(invalid.calls.length, 0);
  });

  it('prepares safe identities durably before any row writes, without provisioning when opted out', async () => {
    const fixture = serviceWithConnection();
    let prepared;
    const result = await fixture.service.handleGenerateIndustryProfiles({
      labUser: 'offline', sandbox: 'apalmer', industry: 'retail', count: 1, prepareTables: false,
      async onPrepared(receipt) {
        await Promise.resolve();
        assert.equal(fixture.calls.some(({ sqlText }) => /^(MERGE|INSERT|UPDATE|BEGIN)/.test(sqlText)), false);
        assert.deepEqual(Object.keys(receipt).sort(), ['profiles', 'runStamp']);
        assert.deepEqual(Object.keys(receipt.profiles[0]).sort(), ['crmId', 'ecid', 'email', 'recipientId']);
        prepared = JSON.parse(JSON.stringify(receipt));
      },
    });
    assert.equal(result.ok, true, JSON.stringify(result.error));
    assert.equal(prepared.profiles[0].ecid, result.profiles[0].ecid);
    assert.equal(prepared.runStamp, result.runStamp);
    assert.equal(fixture.calls.some(({ sqlText }) => /^(CREATE|ALTER TABLE|ALTER VIEW)/.test(sqlText)), false);
    assert.ok(fixture.calls.some(({ sqlText }) => sqlText === 'SELECT READ_ONLY_READY'));
    assert.equal(fixture.isDestroyed(), true);
  });

  it('a rejected prepared receipt prevents every row write and leaves the reserved counter unused', async () => {
    const fixture = serviceWithConnection();
    const result = await fixture.service.handleGenerateIndustryProfiles({
      labUser: 'offline', sandbox: 'apalmer', industry: 'fsi', count: 1, prepareTables: false,
      async onPrepared() { throw new Error('receipt could not be persisted'); },
    });
    assert.equal(result.ok, false);
    assert.match(result.error.message, /receipt could not be persisted/);
    assert.equal(fixture.reservedEmailCount(), 1);
    assert.equal(fixture.calls.some(({ sqlText }) => /^(MERGE|INSERT|UPDATE|BEGIN)/.test(sqlText)), false);
    assert.equal(fixture.isDestroyed(), true);
  });

  it('writes the saved mobile in CRM and shared parent without replacing the primary landline', async () => {
    for (const industry of ['travel', 'fsi', 'retail', 'telecom', 'media', 'sports']) {
      const fixture = serviceWithConnection(undefined, { mobilePhone: '+447700900777' });
      const result = await fixture.service.handleGenerateIndustryProfiles({
        labUser: 'offline', sandbox: 'apalmer', industry, count: 1,
      });
      assert.equal(result.ok, true, JSON.stringify(result.error));
      assert.equal(result.profiles[0].phoneNumber, '+447700900777');
      assert.equal(result.profiles[0].columns.PHONENUMBER, '+447700900777');
      const parent = fixture.calls.find(({ sqlText }) =>
        sqlText.startsWith('MERGE INTO DEMO_DB.LAB.AGENTIC_TRAVEL_PROFILE_CUSTOMER_BASE_PROFILE '));
      const memory = require('./snowflakeMemoryFixture.cjs').snowflakeMemoryFixture();
      memory.execute(parent.sqlText, parent.binds);
      const stored = memory.rows(result.recipientTable)[0];
      assert.equal(stored.PHONENUMBER, '+447700900777', industry);
      assert.equal(stored.PRIMARYPHONE, result.profiles[0].columns.PRIMARYPHONE);
      assert.notEqual(result.profiles[0].columns.PRIMARYPHONE, '+447700900777');
    }
  });

  it('refuses mobile preference drift before reservation, and after atomic reservation before writes', async () => {
    for (const duringReservation of [false, true]) {
      const fixture = serviceWithConnection(undefined, { mobilePhone: '+447700900777', reservedMobilePhone: '+447700900999' });
      const result = await fixture.service.handleGenerateIndustryProfiles({
        labUser: 'offline', sandbox: 'apalmer', industry: 'retail', count: 1, prepareTables: false,
        expectedMobilePhone: duringReservation ? '+447700900777' : '+447700900111',
        onPrepared() { assert.fail('drift must prevent prepared callback'); },
      });
      assert.equal(result.ok, false);
      assert.equal(result.error.code, 'MOBILE_PREFS_CHANGED');
      assert.equal(fixture.reservedEmailCount(), duringReservation ? 1 : 0);
      assert.equal(fixture.calls.some(({ sqlText }) => /^(MERGE|INSERT|UPDATE|BEGIN)/.test(sqlText)), false);
    }
  });

  it('refuses a changed reviewed database/schema before opening a connection or allocating identities', async () => {
    for (const expected of [{ expectedDatabase: 'TRAVEL_DATABASE' }, { expectedSchema: 'AEP_SCHEMA' }]) {
      const fixture = serviceWithConnection();
      const result = await fixture.service.handleGenerateIndustryProfiles({
        labUser: 'offline', sandbox: 'apalmer', industry: 'fsi', count: 1, prepareTables: false, ...expected,
      });
      assert.equal(result.ok, false);
      assert.equal(result.error.code, 'SNOWFLAKE_CONTEXT_CHANGED');
      assert.equal(fixture.calls.length, 0);
      assert.equal(fixture.reservedEmailCount(), 0);
    }
  });

  it('returns uncertain prepared identities when COMMIT acknowledgement or rollback fails, without retrying', async () => {
    for (const commitFailure of [true, false]) {
      const fixture = serviceWithConnection((sql) => {
        if ((commitFailure && sql === 'COMMIT')
          || (!commitFailure && (sql.startsWith('MERGE INTO') || sql === 'ROLLBACK'))) {
          throw new Error('injected uncertain write');
        }
        return [];
      });
      const result = await fixture.service.handleGenerateIndustryProfiles({
        labUser: 'offline', sandbox: 'apalmer', industry: 'fsi', count: 1, prepareTables: false,
      });
      assert.equal(result.ok, false);
      assert.equal(result.outcomeUnknown, true);
      assert.equal(result.error.code, 'SEED_OUTCOME_UNKNOWN');
      assert.equal(result.profiles.length, 1);
      assert.equal(fixture.reservedEmailCount(), 1);
      assert.equal(fixture.calls.filter(({ sqlText }) => sqlText === 'COMMIT').length, commitFailure ? 1 : 0);
      assert.equal(fixture.isDestroyed(), true);
    }
  });

  it('reuses an existing CRM person without allocating another CRM block or email', async () => {
    const fixture = serviceWithConnection((sql) => sql.endsWith('WHERE ECID = ? LIMIT 2')
      ? [{ ECID: 'existing-ecid', EMAIL: 'same@example.test', CRMID: 'CRM2000', TESTPROFILE: true }]
      : [], { allocator: false });
    const result = await fixture.service.handleInsertProfileFromAep({
      labUser: 'offline', sandbox: 'test', industry: 'retail', ecid: 'existing-ecid', email: 'same@example.test',
    });
    assert.equal(result.ok, true, JSON.stringify(result.error));
    assert.equal(result.idempotent, true);
    assert.equal(result.crmId, 'CRM2000');
    assert.ok(result.recipientId);
    assert.equal(fixture.reservedEmailCount(), 0);
    assert.equal(fixture.calls.some(({ sqlText }) => /NEXTVAL|SELECT "INCREMENT"|^INSERT INTO/.test(sqlText)), false);
  });

  it('refuses duplicate ECIDs or a conflicting email without allocating or writing a person', async () => {
    for (const duplicate of [false, true]) {
      const existing = { ECID: 'existing-ecid', EMAIL: 'right@example.test', CRMID: 'CRM2000' };
      const fixture = serviceWithConnection((sql) => sql.endsWith('WHERE ECID = ? LIMIT 2')
        ? duplicate ? [existing, { ...existing, CRMID: 'CRM2001' }] : [existing]
        : []);
      const result = await fixture.service.handleInsertProfileFromAep({
        labUser: 'offline', sandbox: 'test', industry: 'retail', ecid: existing.ECID,
        email: duplicate ? existing.EMAIL : 'wrong@example.test',
      });
      assert.equal(result.ok, false);
      assert.match(result.error.message, duplicate ? /multiple CRM rows/ : /different email/);
      assert.equal(result.error.phase, 'check_existing_ecid');
      assert.equal(fixture.calls.some(({ sqlText }) => /NEXTVAL|^INSERT INTO|^UPDATE |^MERGE /.test(sqlText)), false);
      assert.equal(fixture.reservedEmailCount(), 0);
    }
  });

  it('does not misclassify recipient or privilege errors as inbound IP failures', () => {
    for (const message of [
      'REL.RECIPIENT already exists with an incompatible definition.',
      'Insufficient privileges to operate on view RECIPIENT',
      'Membership metadata unavailable',
    ]) {
      assert.deepEqual(describeConnectError(new Error(message)).hints, []);
    }
    for (const message of ['IP 34.58.81.28 is not allowed', 'IPv4 address blocked', 'network policy blocked access']) {
      assert.ok(describeConnectError(new Error(message)).hints.some((hint) => hint.includes('NETWORK POLICY')));
    }
  });

  it('types nullable arrays in legacy base-profile batches too', async () => {
    const fixture = serviceWithConnection();
    const result = await fixture.service.handleGenerateBaseProfiles({
      labUser: 'offline-user', sandbox: 'test', count: 3, batchSize: 2,
    });
    assert.equal(result.ok, true, JSON.stringify(result.error));
    const inserts = fixture.calls.filter(({ sqlText }) => sqlText.startsWith('INSERT INTO'));
    assert.equal(inserts.length, 2);
    for (const insert of inserts) {
      assert.match(insert.sqlText, /PARSE_JSON\(\?\)::ARRAY/);
      assert.doesNotMatch(insert.sqlText, /VALUES\s*\(/);
      assert.ok(insert.binds.every((value) => !Array.isArray(value)));
    }
    assert.match(inserts[0].sqlText, /UNION ALL SELECT/);
    assert.equal(result.rowcount, 3);
  });

  it('serializes array bindings for AEP dual-load across all six industries', async () => {
    for (const industry of ['travel', 'fsi', 'retail', 'telecom', 'media', 'sports']) {
      const fixture = serviceWithConnection((sql) => {
        if (sql.includes('INFORMATION_SCHEMA.TABLES')) return [{ TABLE_TYPE: 'VIEW', VIEW_DEFINITION: null }];
        if (sql.includes('GET_OBJECT_REFERENCES')) return [{
          REFERENCED_DATABASE_NAME: 'DEMO_DB',
          REFERENCED_SCHEMA_NAME: 'LAB',
          REFERENCED_OBJECT_NAME: 'AGENTIC_TRAVEL_PROFILE_CUSTOMER_BASE_PROFILE',
          REFERENCED_OBJECT_TYPE: 'TABLE',
        }];
        return [];
      });
      const result = await fixture.service.handleInsertProfileFromAep({
        labUser: 'offline-user', sandbox: 'test', industry,
        email: 'aep@example.com', ecid: '12345678901234567890123456789012345678', attributes: {},
      });
      assert.equal(result.ok, true, JSON.stringify(result.error));
      const insert = fixture.calls.find(({ sqlText }) => sqlText.startsWith('INSERT INTO'));
      assert.ok(insert, industry);
      assert.doesNotMatch(insert.sqlText, /VALUES\s*\(/);
      assert.match(insert.sqlText, /SELECT .*PARSE_JSON\(\?\)::ARRAY/);
      const columns = insert.sqlText.match(/\(([^)]+)\) SELECT/)[1].split(', ');
      const tokens = JSON.parse(insert.binds[columns.indexOf('PUSHTOKENS')]);
      assert.equal(tokens.length, 1);
      assert.match(tokens[0], /^demo-fcm-/);
      assert.ok(insert.binds.every((value) => !Array.isArray(value)), industry);
      if (industry === 'travel') {
        const expressions = insert.sqlText.split(' SELECT ')[1].split(', ');
        for (const column of ['FAVORITEDESTINATIONS', 'SPECIALASSISTANCE']) {
          assert.equal(expressions[columns.indexOf(column)], 'PARSE_JSON(?)::ARRAY');
          assert.equal(insert.binds[columns.indexOf(column)], null);
        }
      }
      assert.ok(fixture.calls.some(({ sqlText }) => sqlText === 'COMMIT'));
      assert.equal(fixture.calls.some(({ sqlText }) => sqlText.startsWith('CREATE VIEW')), false);
      assert.equal(fixture.isDestroyed(), true);
    }
  });

  it('preserves the failing statement query ID before rolling back dual-load', async () => {
    const fixture = serviceWithConnection((sql) => {
      if (sql.startsWith('INSERT INTO')) {
        const error = new Error('injected compilation failure');
        error.code = '002040';
        error.sqlState = '42601';
        throw error;
      }
      return [];
    }, { failureStatementId: 'offline-query-id' });
    const result = await fixture.service.handleInsertProfileFromAep({
      labUser: 'offline-user', sandbox: 'test', industry: 'fsi',
      email: 'aep@example.com', ecid: '12345678901234567890123456789012345678', attributes: {},
    });
    assert.equal(result.ok, false);
    assert.equal(result.error.queryId, 'offline-query-id');
    assert.equal(result.error.code, '002040');
    assert.equal(result.error.sqlState, '42601');
    assert.equal(result.error.phase, 'insert_profile_transaction');
    assert.equal(fixture.calls.at(-1).sqlText, 'ROLLBACK');
    assert.equal(fixture.calls.some(({ sqlText }) => sqlText === 'COMMIT'), false);
    assert.equal(fixture.isDestroyed(), true);
  });

  it('binds shared persona values without re-randomizing across all six industries', async () => {
    for (const industry of ['travel', 'fsi', 'retail', 'telecom', 'media', 'sports']) {
      const fixture = serviceWithConnection();
      const result = await fixture.service.handleInsertProfileFromAep({
        labUser: 'offline-user', sandbox: 'test', industry,
        email: 'aep@example.com', ecid: '12345678901234567890123456789012345678',
        attributes: {
          'person.name.firstName': 'SameName',
          'person.birthDate': '1980-04-05',
          'orderProfile.lifetimeValue': 0,
          'mobilePhone.number': '+441234567890',
          'homeAddress.city': 'SameCity',
          ...(industry === 'sports' ? { 'industrySports.fanFlags.streamLive': false } : {}),
        },
      });
      assert.equal(result.ok, true, JSON.stringify(result.error));
      const insert = fixture.calls.find(({ sqlText }) => sqlText.startsWith('INSERT INTO'));
      const columns = insert.sqlText.match(/\(([^)]+)\) SELECT/)[1].split(', ');
      for (const [column, value] of Object.entries({
        FIRSTNAME: 'SameName', DATEOFBIRTH: '1980-04-05', LIFETIMEVALUE: 0,
        PHONENUMBER: '+441234567890', PRIMARYPHONE: '+441234567890', ADDRESSCITY: 'SameCity',
      })) {
        assert.equal(insert.binds[columns.indexOf(column)], value, `${industry}.${column}`);
      }
      if (industry === 'sports') assert.equal(insert.binds[columns.indexOf('STREAMLIVE')], false);
      assert.equal(fixture.isDestroyed(), true);
    }
  });

  it('surfaces conflicting persona attributes without committing a CRM insert', async () => {
    const fixture = serviceWithConnection();
    const result = await fixture.service.handleInsertProfileFromAep({
      labUser: 'offline-user', sandbox: 'test', industry: 'fsi',
      email: 'aep@example.com', ecid: '12345678901234567890123456789012345678',
      attributes: { 'fsiProfile.customerValue.creditScore': 800, 'individualCharacteristics.core.creditScore': 484 },
    });
    assert.equal(result.ok, false);
    assert.equal(result.error.phase, 'build_crm_row');
    assert.match(result.error.message, /Conflicting persona values/);
    assert.equal(fixture.calls.some(({ sqlText }) => sqlText.startsWith('INSERT INTO') || sqlText === 'COMMIT'), false);
    assert.equal(fixture.isDestroyed(), true);
  });

  it('rejects missing or stale email preferences before connecting or reserving IDs', async () => {
    for (const baseEmail of ['', 'new@example.com']) {
      const fixture = serviceWithConnection(undefined, { baseEmail });
      const result = await fixture.service.handleGenerateIndustryProfiles({
        labUser: 'offline-user', sandbox: 'test', industry: 'retail', count: 2,
        expectedBaseEmail: 'old@example.com',
      });
      assert.equal(result.ok, false);
      assert.match(result.error.code, /EMAIL_PREFS_/);
      assert.equal(fixture.calls.length, 0);
      assert.equal(fixture.reservedEmailCount(), 0);
    }
  });

  it('requires the migrated sequence before reserving emails or writing any profile data', async () => {
    const fixture = serviceWithConnection(undefined, { allocator: false });
    const result = await fixture.service.handleGenerateIndustryProfiles({
      labUser: 'offline-user', sandbox: 'test', industry: 'retail', count: 2,
    });
    assert.equal(result.ok, false);
    assert.match(result.error.message, /allocator.*migration|CRM sequence migration/);
    assert.equal(fixture.reservedEmailCount(), 0);
    assert.equal(fixture.calls.some(({ sqlText }) => /^MERGE|^BEGIN/.test(sqlText)), false);
    assert.equal(fixture.isDestroyed(), true);
  });

  it('API seeding and AEP dual-load consume the same physical-target sequence', async () => {
    const fixture = serviceWithConnection();
    const seeded = await fixture.service.handleGenerateIndustryProfiles({
      labUser: 'offline-user', sandbox: 'test', industry: 'retail', count: 2,
    });
    const dual = await fixture.service.handleInsertProfileFromAep({
      labUser: 'offline-user', sandbox: 'test', industry: 'fsi',
      email: 'aep@example.com', ecid: '12345678901234567890123456789012345678', attributes: {},
    });
    assert.equal(seeded.ok, true);
    assert.equal(dual.ok, true, JSON.stringify(dual.error));
    const allocations = fixture.calls.filter(({ sqlText }) => sqlText.endsWith('.NEXTVAL AS START_INDEX'));
    assert.equal(allocations.length, 2);
    assert.equal(allocations[0].sqlText, allocations[1].sqlText);
    assert.match(allocations[0].sqlText, /DEMO_DB.LAB.AEP_LAB_RECIPIENT_CRM_SEQUENCE/);
    assert.notEqual(dual.crmId, seeded.profiles[0].crmId);
  });

  it('runs the page endpoint through parent and child writes for all six industries', async () => {
    for (const industry of ['travel', 'fsi', 'retail', 'telecom', 'media', 'sports']) {
      const fixture = serviceWithConnection();
      const result = await fixture.service.handleGenerateIndustryProfiles({
        labUser: 'offline-user', sandbox: 'test', industry, count: 2,
      });
      assert.equal(result.ok, true, JSON.stringify(result.error));
      assert.equal(result.recipientRowcount, 2);
      assert.equal(result.tableRowcounts[result.recipientTable], 2);
      assert.ok(Object.keys(result.tableRowcounts).length > 2);
      assert.equal(result.profiles[0].recipientId, result.profiles[0].columns.RECIPIENT_ID);
      assert.equal(result.emailAllocation.nextCounterN, 3);
      assert.equal(result.profiles[1].emailCounterN, 2);
      assert.equal(fixture.reservedEmailCount(), 2);
      assert.match(fixture.calls.at(-1).sqlText, /^SELECT ECID, _RECORDCREATEDTIMESTAMP/);
      assert.equal(result.profiles[0].columns._RECORDUPDATEDTIMESTAMP, '2026-10-31T19:40:50.000Z');
      assert.equal(fixture.isDestroyed(), true);
    }
  });

  it('returns failure and rolls back the parent when a source write fails', async () => {
    const fixture = serviceWithConnection((sql) => {
      if (sql.startsWith('MERGE INTO') && sql.includes('AGENTIC_RETAIL_PROFILE_CUSTOMER target')) {
        throw new Error('injected source write failure');
      }
      return [];
    });
    const result = await fixture.service.handleGenerateIndustryProfiles({
      labUser: 'offline-user', sandbox: 'test', industry: 'retail', count: 1,
    });
    assert.equal(result.ok, false);
    assert.match(result.error.message, /injected source write failure/);
    assert.ok(result.error.hints.some((hint) => /reserved.*not be reused/.test(hint)));
    assert.equal(fixture.calls.at(-1).sqlText, 'ROLLBACK');
    assert.equal(fixture.isDestroyed(), true);
  });

  for (const phase of ['publication', 'readback']) {
    it(`returns committed identities for a ${phase} failure without regenerating or rolling back`, async () => {
      const fixture = serviceWithConnection((sql) => {
        if ((phase === 'publication' && sql.startsWith('UPDATE DEMO_DB.LAB.AGENTIC_FSI_PROFILE_CUSTOMER SET'))
          || (phase === 'readback' && sql.startsWith('SELECT ECID, _RECORDCREATEDTIMESTAMP'))) {
          throw new Error(`injected ${phase} failure`);
        }
        return [];
      });
      const result = await fixture.service.handleGenerateIndustryProfiles({
        labUser: 'offline-user', sandbox: 'test', industry: 'fsi', count: 1,
      });
      assert.equal(result.ok, false);
      assert.equal(result.committed, true);
      assert.equal(result.error.code, phase === 'publication' ? 'SEED_TIMESTAMP_REFRESH_FAILED' : 'SEED_METADATA_READBACK_FAILED');
      assert.equal(result.profiles.length, 1);
      assert.equal(result.tableRowcounts['DEMO_DB.LAB.AGENTIC_FSI_PROFILE_CUSTOMER'], 1);
      assert.equal(fixture.reservedEmailCount(), 1);
      assert.equal(fixture.calls.filter(({ sqlText }) => sqlText === 'COMMIT').length, 1);
      assert.equal(fixture.calls.some(({ sqlText }) => sqlText === 'ROLLBACK'), false);
      assert.equal(fixture.isDestroyed(), true);
    });
  }
  it('keeps legacy/custom base dual-load targets independent of the shared parent', async () => {
    for (const table of ['BASE_PROFILES', 'CUSTOM_BASE']) {
      const fixture = serviceWithConnection();
      const result = await fixture.service.handleInsertProfileFromAep({
        labUser: 'offline-user', sandbox: 'test', table,
        email: 'demo@example.com', ecid: '123', attributes: {},
      });
      assert.equal(result.ok, true, JSON.stringify(result.error));
      assert.equal(result.schemaKey, 'BASE_PROFILES');
      assert.equal(result.columnsWritten, 38);
      assert.ok(fixture.calls[0].sqlText.startsWith(`CREATE TABLE IF NOT EXISTS DEMO_DB.LAB.${table}`));
      assert.equal(fixture.calls.some(({ sqlText }) => sqlText.includes('REL.RECIPIENT')), false);
      assert.equal(fixture.calls.some(({ sqlText }) => sqlText.includes('RECIPIENT_ID')), false);
      assert.equal(fixture.isDestroyed(), true);
    }
  });
});

describe('snowflakeDataGeneratorService email alignment', () => {
  it('generateBaseProfileRow uses emailOverride for EMAIL columns', () => {
    const scaled = scaleEmail('adamp.adobedemo@gmail.com', 1, new Date('2026-07-22T12:00:00Z'));
    const row = generateBaseProfileRow(1001, '2026-07-22T12:00:00.000Z', 99, scaled);
    const obj = rowToObject(row);
    assert.equal(obj.EMAIL, scaled);
    assert.equal(obj.PERSONALEMAIL_ADDRESS, scaled);
    assert.equal(scaled, 'adamp.adobedemo+22072026-1@gmail.com');
  });

  it('legacy generateAgenticEmail keeps Agentic plus-plus scheme', () => {
    const legacy = generateAgenticEmail(3);
    assert.match(legacy, /^adamp\.adobedemo\+\d{8}\+3@gmail\.com$/);
  });

  it('generateEcid returns a canonical Edge-acceptable 38-digit AEP identity', () => {
    const ecid = generateEcid();
    assert.match(ecid, /^\d{38}$/);
    assert.ok(isCanonicalEcid(ecid), `expected a canonical ECID, got ${ecid}`);
  });

  it('dual_load path email override matches generation prefs hyphen format', () => {
    const prefsEmail = 'apalmer+22072026-5@adobetest.com';
    const row = generateBaseProfileRow(2000, '2026-07-22T12:00:00.000Z', 1, prefsEmail);
    const obj = rowToObject(row);
    assert.equal(obj.EMAIL, prefsEmail);
    assert.match(obj.EMAIL, /\+\d{8}-\d+@/);
  });

  it('resolveDualLoadInsertSchema uses travel mapper for AGENTIC_TRAVEL_PROFILE_CUSTOMER', () => {
    const travel = resolveDualLoadInsertSchema('AGENTIC_TRAVEL_PROFILE_CUSTOMER');
    assert.equal(travel.schemaKey, 'AGENTIC_TRAVEL_PROFILE_CUSTOMER');
    assert.equal(travel.defaultMode, 'crm_generate');
    assert.equal(typeof travel.generateRow, 'function');
    assert.equal(travel.skipCreateTable, true);
    assert.ok(travel.columns.includes('DATEOFBIRTH'));
    assert.ok(!travel.columns.includes('BIRTHDATE'));

    const legacy = resolveDualLoadInsertSchema('BASE_PROFILES');
    assert.equal(legacy.schemaKey, 'BASE_PROFILES');
    assert.equal(legacy.skipCreateTable, false);
    assert.ok(legacy.columns.includes('BIRTHDATE'));
    for (const table of ['BASE_PROFILES', 'CUSTOM_BASE']) {
      const withIndustry = resolveDualLoadInsertSchema(table, 'travel');
      assert.equal(withIndustry.schemaKey, 'BASE_PROFILES');
      assert.equal(withIndustry.industry, null);
      assert.equal(withIndustry.skipCreateTable, false);
    }
  });

  it('resolveDualLoadInsertSchema routes every new industry table to crm_generate', () => {
    for (const industry of ['fsi', 'retail', 'telecom', 'media', 'sports']) {
      const schema = resolveDualLoadInsertSchema('', industry);
      assert.equal(schema.industry, industry);
      assert.equal(schema.defaultMode, 'crm_generate');
      assert.equal(typeof schema.generateRow, 'function');
      assert.ok(schema.columns.includes('LIFETIMEVALUE'));
      assert.ok(schema.columns.length >= 39);
    }
  });

  it('rejects an industry/table mismatch before attempting a Snowflake connection', async () => {
    await assert.rejects(
      handleInsertProfileFromAep({
        labUser: 'test-user',
        sandbox: 'test',
        industry: 'fsi',
        table: 'AGENTIC_RETAIL_PROFILE_CUSTOMER',
        email: 'test@example.com',
        ecid: '123',
      }),
      /belongs to industry retail, not fsi/,
    );
  });

  it('rejects an unsupported governed batch industry before connecting', async () => {
    await assert.rejects(
      handleGenerateIndustryProfiles({
        labUser: 'test-user',
        sandbox: 'test',
        industry: 'public',
        count: 1,
      }),
      /Unsupported Snowflake CRM industry "public"/,
    );
  });

  it('dual-load insert mapping writes Python-runner timestamps into travel row binds', () => {
    const { mapRow } = resolveDualLoadInsertSchema('AGENTIC_TRAVEL_PROFILE_CUSTOMER');
    const runStamp = '2026-07-22T21:49:38.000Z';
    const expectedStamp = '2026-07-22 21:49:38.000';
    const { row, rowObject } = mapRow({
      email: 'apalmer+22072026-1@adobetest.com',
      ecid: '00000000000000000000000000000001',
      crmId: 'CRM1001',
      attributes: {},
      runStamp,
    });

    assert.equal(rowObject._RECORDCREATEDTIMESTAMP, expectedStamp);
    assert.equal(rowObject._RECORDUPDATEDTIMESTAMP, expectedStamp);
    assert.equal(row[TRAVEL_CREATED_IDX], expectedStamp);
    assert.equal(row[TRAVEL_UPDATED_IDX], expectedStamp);
  });

  it('dual-load travel mapper binds persona fields from nested AEP attributes', () => {
    const { mapRow } = resolveDualLoadInsertSchema('AGENTIC_TRAVEL_PROFILE_CUSTOMER');
    const { rowObject } = mapRow({
      email: 'apalmer+22072026-2@adobetest.com',
      ecid: '40000000000000000000000000000003',
      crmId: 'CRM1003',
      attributes: {
        person: {
          name: { firstName: 'Alex', lastName: 'Traveler' },
          gender: 'female',
          birthDate: '1990-05-15',
        },
        mobilePhone: { number: '+447425627462' },
        testProfile: true,
      },
      runStamp: '2026-07-22T22:00:00.000Z',
    });

    assert.equal(rowObject.FIRSTNAME, 'Alex');
    assert.equal(rowObject.LASTNAME, 'Traveler');
    assert.equal(rowObject.EMAIL, 'apalmer+22072026-2@adobetest.com');
    assert.equal(rowObject.ECID, '40000000000000000000000000000003');
    assert.equal(rowObject.DATEOFBIRTH, '1990-05-15');
    assert.equal(rowObject.PRIMARYEMAIL, 'apalmer+22072026-2@adobetest.com');
    assert.equal(rowObject.LIFETIMEVALUE, 0);
  });
});
