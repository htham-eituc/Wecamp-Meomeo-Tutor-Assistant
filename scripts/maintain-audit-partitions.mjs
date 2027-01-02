import pg from 'pg';
import { pathToFileURL } from 'node:url';
import { validateMigrationEnvironment } from './migrate-production.mjs';

/** Explicit operator task; never uses DATABASE_URL or starts the application. */
export async function maintainAuditPartitions(environment, createClient = options => new pg.Client(options)) {
  validateMigrationEnvironment(environment);
  const months = Number(environment.AUDIT_PARTITION_MONTHS_AHEAD ?? 12);
  if (!Number.isInteger(months) || months < 1 || months > 24) {
    throw new Error('AUDIT_PARTITION_MONTHS_AHEAD must be an integer from 1 through 24.');
  }
  const client = createClient({ connectionString: environment.DATABASE_MIGRATION_URL, connectionTimeoutMillis: 10_000 });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '5min'");
    await client.query('LOCK TABLE public.attendance_audit_events IN ACCESS EXCLUSIVE MODE');
    // Finish this read before any helper can replace DEFAULT. Calling the DDL
    // helper inside a SELECT that scans DEFAULT would keep that old table active.
    const { rows: backlog } = await client.query(`SELECT DISTINCT
      to_char(changed_at AT TIME ZONE 'UTC', 'YYYY-MM-01') AS month
      FROM public.attendance_audit_events_default
      WHERE isfinite(changed_at) AND changed_at >= TIMESTAMPTZ '0001-01-01 00:00:00+00'
        AND changed_at < TIMESTAMPTZ '10000-01-01 00:00:00+00'
      ORDER BY month LIMIT 25`);
    if (backlog.length > 24) throw new Error('More than 24 DEFAULT months need catch-up; review and maintain them in explicit batches.');
    for (const row of backlog) await client.query('SELECT meodesk_private.ensure_attendance_audit_month($1::date)', [row.month]);
    await client.query(`SELECT meodesk_private.ensure_attendance_audit_month(
      (date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE 'UTC') + n * INTERVAL '1 month')::date)
      FROM generate_series(-1, $1::integer) AS horizon(n)`, [months]);
    const { rows: [summary] } = await client.query(`SELECT
      (SELECT count(*)::text FROM public.attendance_audit_events_default) AS default_rows,
      (SELECT count(*)::int FROM pg_inherits WHERE inhparent = 'public.attendance_audit_events'::regclass) AS partitions`);
    await client.query('COMMIT');
    return summary;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* The connection may not have opened. */ }
    throw error;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await maintainAuditPartitions(process.env);
    console.log(`Audit partitions ready: ${result.partitions} partitions; ${result.default_rows} rows in DEFAULT.`);
  } catch {
    // Driver errors can contain infrastructure details; never print the connection string.
    console.error('Audit partition maintenance failed. Check the dedicated migration connection and database logs.');
    process.exitCode = 1;
  }
}
