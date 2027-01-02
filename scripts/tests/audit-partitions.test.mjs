import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maintainAuditPartitions } from '../maintain-audit-partitions.mjs';

const environment = { NODE_ENV: 'production', DATABASE_MIGRATION_URL: 'postgresql://operator:secret@localhost:5432/test' };
test('audit maintenance requires dedicated operator credentials and bounds the horizon before connecting', async () => {
  const connect = () => { throw new Error('must not connect'); };
  for (const env of [{}, { ...environment, NODE_ENV: 'development' }, { ...environment, DATABASE_MIGRATION_URL: 'postgresql://u:p@localhost:6543/test' },
    ...['0', '25', '1.5', 'invalid'].map(AUDIT_PARTITION_MONTHS_AHEAD => ({ ...environment, AUDIT_PARTITION_MONTHS_AHEAD }))]) {
    await assert.rejects(maintainAuditPartitions(env, connect), error => !error.message.includes('must not connect'));
  }
});

test('audit maintenance uses one bounded transaction and reports only aggregate metadata', async () => {
  const calls = [];
  let options;
  const result = await maintainAuditPartitions(environment, config => {
    options = config;
    return {
      connect: async () => calls.push('connect'),
      query: async (sql, parameters) => { calls.push({ sql, parameters }); return { rows: sql.includes('SELECT DISTINCT') ? [{ month: '2026-12-01' }] : [{ default_rows: '2', partitions: 17 }] }; },
      end: async () => calls.push('end'),
    };
  });
  assert.equal(options.connectionString, environment.DATABASE_MIGRATION_URL);
  assert.equal(options.connectionTimeoutMillis, 10000);
  const catchup = calls.find(call => call.sql?.includes('ensure_attendance_audit_month($1'));
  const horizon = calls.find(call => call.sql?.includes('generate_series'));
  assert.deepEqual(catchup.parameters, ['2026-12-01']);
  assert.deepEqual(horizon.parameters, [12]);
  assert.match(horizon.sql, /AT TIME ZONE 'UTC'/);
  assert.equal(calls.at(-2).sql, 'COMMIT');
  assert.equal(calls.at(-1), 'end');
  assert.deepEqual(result, { default_rows: '2', partitions: 17 });
});

test('audit maintenance rolls back failed DDL and always closes the connection', async () => {
  const calls = [];
  await assert.rejects(maintainAuditPartitions(environment, () => ({
    connect: async () => {},
    query: async sql => { calls.push(sql); if (sql.includes('ensure_attendance')) throw new Error('lock timeout'); return { rows: [] }; },
    end: async () => calls.push('end'),
  })), /lock timeout/);
  assert.deepEqual(calls.slice(-2), ['ROLLBACK', 'end']);
  assert.ok(!calls.includes('COMMIT'));
});

test('audit maintenance bounds large DEFAULT catch-up before creating any partitions', async () => {
  const calls = [];
  await assert.rejects(maintainAuditPartitions(environment, () => ({
    connect: async () => {},
    query: async sql => { calls.push(sql); return { rows: sql.includes('SELECT DISTINCT') ? Array.from({ length: 25 }, () => ({ month: '2020-01-01' })) : [] }; },
    end: async () => {},
  })), /More than 24/);
  assert.equal(calls.at(-1), 'ROLLBACK');
  assert.ok(!calls.some(sql => sql.includes('SELECT meodesk_private.ensure')));
});
