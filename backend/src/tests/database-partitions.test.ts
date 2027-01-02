import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

// Real embedded PostgreSQL; never loads .env, Prisma's runtime adapter or a network URL.
const db = new PGlite();
const migration = (name: string) => readFile(new URL(`../../prisma/migrations/${name}/migration.sql`, import.meta.url), "utf8");
const tutor = randomUUID(), lesson = randomUUID(), participant = randomUUID();
const event = () => [randomUUID(), lesson, participant, tutor, "PENDING", "PRESENT"];
const insert = async (changedAt: string, values = event()) => {
  await db.query(`INSERT INTO attendance_audit_events
    (id, lesson_session_id, lesson_participant_id, changed_by_user_id, previous_attendance_status, new_attendance_status, changed_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7)`, [...values, changedAt]);
  return values[0];
};

before(async () => {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE audit_reader;
    CREATE SCHEMA meodesk_private;
    CREATE TYPE attendance_status AS ENUM ('PENDING','PRESENT','ABSENT','NO_SHOW');
    CREATE TYPE bill_item_type AS ENUM ('SESSION','MONTHLY','COURSE','WORKSHOP','PREPAID_PACKAGE');
    CREATE TABLE app_users (id uuid PRIMARY KEY);
    CREATE TABLE lesson_sessions (id uuid PRIMARY KEY, tutor_id uuid NOT NULL REFERENCES app_users(id));
    CREATE TABLE lesson_participants (id uuid PRIMARY KEY, lesson_session_id uuid NOT NULL REFERENCES lesson_sessions(id), attendance_status attendance_status NOT NULL);
    CREATE TABLE bills (id uuid PRIMARY KEY, enrollment_id uuid NOT NULL, issued_at timestamptz NOT NULL);
    CREATE TABLE bill_items (id uuid PRIMARY KEY, enrollment_id uuid NOT NULL, item_type bill_item_type NOT NULL, created_at timestamptz NOT NULL);
    CREATE TABLE notifications (id uuid PRIMARY KEY, recipient_user_id uuid NOT NULL, created_at timestamptz NOT NULL, deleted_at timestamptz);
  `);
  const baseline = await migration("20261216_init_meodesk");
  const immutable = baseline.match(/CREATE FUNCTION meodesk_private\.reject_mutation\(\) RETURNS trigger[\s\S]*?END;\s*\$\$;/);
  assert.ok(immutable, "Use the actual immutable-row function from the baseline");
  await db.exec(immutable[0]);
  // Supabase-style defaults must not reopen direct access on newly created children.
  await db.exec("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role");
  await db.exec(await migration("20261229000000_add_attendance_audit_events"));
  await db.exec("GRANT SELECT ON attendance_audit_events TO audit_reader");
  await db.query("INSERT INTO app_users VALUES ($1)", [tutor]);
  await db.query("INSERT INTO lesson_sessions VALUES ($1,$2)", [lesson, tutor]);
  await db.query("INSERT INTO lesson_participants VALUES ($1,$2,'PRESENT')", [participant, lesson]);
});
after(async () => { await db.close(); });

test("a failed audit-table replacement rolls back data, indexes, partitions and helper functions", async () => {
  await insert("2023-05-14T00:00:00Z");
  const before = await db.query("SELECT row_to_json(a)::text AS event FROM attendance_audit_events a");
  await db.exec("CREATE VIEW audit_reference AS SELECT id FROM attendance_audit_events");
  await assert.rejects(db.exec(await migration("20270103000000_query_indexes_and_audit_partitions")), /depend/);
  await db.exec("ROLLBACK");
  const after = await db.query("SELECT row_to_json(a)::text AS event FROM attendance_audit_events a");
  assert.deepEqual(after.rows, before.rows);
  const { rows } = await db.query<{ kind: string; stale: string | null; helper: string | null }>(`SELECT relkind AS kind,
    to_regclass('attendance_audit_events_unpartitioned')::text AS stale,
    to_regprocedure('meodesk_private.ensure_attendance_audit_month(date)')::text AS helper
    FROM pg_class WHERE oid = 'attendance_audit_events'::regclass`);
  assert.deepEqual(rows, [{ kind: "r", stale: null, helper: null }]);
  const indexes = await db.query(`SELECT 1 FROM pg_indexes WHERE indexname IN
    ('bills_enrollment_issue_history','bill_items_latest_prepaid_package','notifications_active_history')`);
  assert.equal(indexes.rows.length, 0, "All three index builds roll back with the blocked table replacement");
  await db.exec("DROP VIEW audit_reference");
});

test("partition migration preserves historical events including statuses that have since changed", async () => {
  await insert("2024-01-31T23:59:59.999999Z");
  await insert("2024-02-01T00:00:00Z");
  await insert("2026-05-13T04:00:00Z");
  const before = await db.query("SELECT row_to_json(a)::text AS event FROM attendance_audit_events a ORDER BY id");
  await db.query("UPDATE lesson_participants SET attendance_status = 'ABSENT' WHERE id = $1", [participant]);
  await db.exec(await migration("20270103000000_query_indexes_and_audit_partitions"));
  const after = await db.query("SELECT row_to_json(a)::text AS event FROM attendance_audit_events a ORDER BY id");
  assert.deepEqual(after.rows, before.rows);
  const routed = await db.query<{ partition: string }>("SELECT DISTINCT tableoid::regclass::text AS partition FROM attendance_audit_events ORDER BY partition");
  assert.deepEqual(routed.rows.map(r => r.partition), ["attendance_audit_events_y2023m05", "attendance_audit_events_y2024m01", "attendance_audit_events_y2024m02", "attendance_audit_events_y2026m05"]);
  const key = await db.query<{ columns: string[] }>(`SELECT array_agg(a.attname ORDER BY k.ordinality) AS columns FROM pg_constraint c,
    unnest(c.conkey) WITH ORDINALITY k(attnum, ordinality) JOIN pg_attribute a ON a.attnum = k.attnum
    WHERE c.conrelid = 'attendance_audit_events'::regclass AND c.contype = 'p' AND a.attrelid = c.conrelid`);
  assert.deepEqual(key.rows[0].columns, ["id", "changed_at"]);
  await db.query("UPDATE lesson_participants SET attendance_status = 'PRESENT' WHERE id = $1", [participant]);
});

test("the consolidated migration creates indexes with the intended order, predicates and valid catalogs", async () => {
  const { rows } = await db.query<{ indexname: string; indexdef: string }>(`SELECT indexname, indexdef FROM pg_indexes
    WHERE indexname IN ('bills_enrollment_issue_history','bill_items_latest_prepaid_package','notifications_active_history') ORDER BY indexname`);
  assert.equal(rows.length, 3);
  assert.match(rows[0].indexdef, /enrollment_id, created_at DESC, id DESC/);
  assert.match(rows[0].indexdef, /WHERE.*PREPAID_PACKAGE/);
  assert.match(rows[1].indexdef, /enrollment_id, issued_at DESC, id DESC/);
  assert.match(rows[2].indexdef, /recipient_user_id, created_at DESC, id DESC/);
  assert.match(rows[2].indexdef, /WHERE.*deleted_at IS NULL/);
  const invalid = await db.query(`SELECT 1 FROM pg_index WHERE NOT indisvalid OR NOT indisready`);
  assert.equal(invalid.rows.length, 0);
});

test("parent and all partitions retain RLS, browser denial, history indexes and audit triggers", async () => {
  const { rows } = await db.query<{ relation: string; secured: boolean; triggers: number; indexes: number; reader: boolean }>(`
    SELECT c.relname AS relation, c.relrowsecurity AND NOT has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      AND NOT has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS secured,
      (SELECT count(*)::int FROM pg_trigger WHERE tgrelid = c.oid AND NOT tgisinternal AND tgenabled = 'O') AS triggers,
      (SELECT count(*)::int FROM pg_index WHERE indrelid = c.oid AND indisvalid) AS indexes,
      has_table_privilege('audit_reader',c.oid,'SELECT') AS reader
    FROM pg_class c WHERE c.oid = 'attendance_audit_events'::regclass OR c.oid IN
      (SELECT inhrelid FROM pg_inherits WHERE inhparent = 'attendance_audit_events'::regclass)`);
  for (const row of rows) {
    assert.equal(row.secured, true, row.relation);
    assert.equal(row.triggers, 2, row.relation);
    assert.equal(row.indexes, 3, row.relation);
    assert.equal(row.reader, true, row.relation);
  }
  const execute = await db.query<{ allowed: boolean }>(`SELECT has_function_privilege('anon','meodesk_private.ensure_attendance_audit_month(date)','EXECUTE')
    OR has_function_privilege('authenticated','meodesk_private.ensure_attendance_audit_month(date)','EXECUTE')
    OR has_function_privilege('service_role','meodesk_private.ensure_attendance_audit_month(date)','EXECUTE') AS allowed`);
  assert.equal(execute.rows[0].allowed, false);
});

test("new writes keep context, no-op, foreign-key and immutability protections", async () => {
  const id = await insert("2024-02-15T12:00:00Z");
  const wrong = event(); wrong[3] = randomUUID();
  await assert.rejects(insert("2024-02-15T12:01:00Z", wrong), /Invalid attendance audit context/);
  const noop = event(); noop[4] = "PRESENT";
  await assert.rejects(insert("2024-02-15T12:01:00Z", noop), /attendance_audit_status_changed/);
  await assert.rejects(db.query("UPDATE attendance_audit_events SET changed_at = now() WHERE id = $1", [id]), /immutable/);
  await assert.rejects(db.query("DELETE FROM attendance_audit_events WHERE id = $1", [id]), /immutable/);
  await assert.rejects(db.query("DELETE FROM lesson_participants WHERE id = $1", [participant]), /foreign key/);
});

test("default partition accepts out-of-horizon writes and maintenance safely redistributes backlog", async () => {
  const id = await insert("2099-02-15T00:00:00Z");
  const remain = await insert("2099-03-15T00:00:00Z");
  const before = await db.query("SELECT row_to_json(a)::text AS event FROM attendance_audit_events a WHERE id IN ($1,$2) ORDER BY id", [id, remain]);
  await db.query("UPDATE lesson_participants SET attendance_status = 'ABSENT' WHERE id = $1", [participant]);
  await db.query("SELECT meodesk_private.ensure_attendance_audit_month('2099-02-01')");
  const after = await db.query("SELECT row_to_json(a)::text AS event FROM attendance_audit_events a WHERE id IN ($1,$2) ORDER BY id", [id, remain]);
  assert.deepEqual(after.rows, before.rows);
  const routed = await db.query<{ partition: string }>("SELECT tableoid::regclass::text AS partition FROM attendance_audit_events WHERE id = $1", [id]);
  assert.equal(routed.rows[0].partition, "attendance_audit_events_y2099m02");
  const fallback = await db.query<{ partition: string }>("SELECT tableoid::regclass::text AS partition FROM attendance_audit_events WHERE id = $1", [remain]);
  assert.equal(fallback.rows[0].partition, "attendance_audit_events_default");
  await assert.rejects(db.query("DELETE FROM attendance_audit_events_default WHERE id = $1", [remain]), /immutable/);
  await assert.rejects(db.query("UPDATE attendance_audit_events_y2099m02 SET new_attendance_status = 'NO_SHOW' WHERE id = $1", [id]), /immutable/);
  await db.query("UPDATE lesson_participants SET attendance_status = 'PRESENT' WHERE id = $1", [participant]);
});

test("partition maintenance is idempotent, timezone independent and retains security after catch-up", async () => {
  await db.exec("SET TIME ZONE 'Asia/Ho_Chi_Minh'");
  await db.query("SELECT meodesk_private.ensure_attendance_audit_month('2099-03-25')");
  await db.query("SELECT meodesk_private.ensure_attendance_audit_month('2099-03-01')");
  await insert("2099-03-31T23:59:59.999999Z");
  const id = await insert("2099-04-01T00:00:00Z");
  const { rows } = await db.query<{ partition: string }>("SELECT tableoid::regclass::text AS partition FROM attendance_audit_events WHERE id = $1", [id]);
  assert.equal(rows[0].partition, "attendance_audit_events_default");
  const invalid = await db.query(`SELECT 1 FROM pg_class c JOIN pg_inherits i ON i.inhrelid=c.oid
    WHERE i.inhparent='attendance_audit_events'::regclass AND
      (NOT c.relrowsecurity OR has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
       OR (SELECT count(*) FROM pg_index WHERE indrelid=c.oid AND indisvalid) <> 3
       OR (SELECT count(*) FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal AND tgenabled='O') <> 2)`);
  assert.equal(invalid.rows.length, 0);
  await db.exec("SET TIME ZONE 'UTC'");
});

test("changed_at predicates prune unrelated audit partitions", async () => {
  const { rows } = await db.query<{ "QUERY PLAN": string }>(`EXPLAIN SELECT * FROM attendance_audit_events
    WHERE changed_at >= '2024-02-01T00:00:00Z'::timestamptz AND changed_at < '2024-03-01T00:00:00Z'::timestamptz`);
  const plan = rows.map(row => row["QUERY PLAN"]).join("\n");
  assert.match(plan, /attendance_audit_events_y2024m02/);
  assert.doesNotMatch(plan, /attendance_audit_events_y2024m01|attendance_audit_events_default|attendance_audit_events_y2099/);
});

test("a blocked DEFAULT replacement rolls back redistribution without losing or exposing rows", async () => {
  const id = await insert("2087-01-15T00:00:00Z");
  const before = await db.query("SELECT row_to_json(a)::text AS event FROM attendance_audit_events a WHERE id = $1", [id]);
  await db.exec("CREATE VIEW default_reference AS SELECT id FROM attendance_audit_events_default");
  await assert.rejects(db.query("SELECT meodesk_private.ensure_attendance_audit_month('2087-01-01')"), /depend/);
  const after = await db.query("SELECT row_to_json(a)::text AS event FROM attendance_audit_events a WHERE id = $1", [id]);
  assert.deepEqual(after.rows, before.rows);
  const { rows } = await db.query<{ partition: string; stale: string | null }>(`SELECT tableoid::regclass::text AS partition,
    to_regclass('attendance_audit_events_y2087m01')::text AS stale FROM attendance_audit_events WHERE id = $1`, [id]);
  assert.deepEqual(rows, [{ partition: "attendance_audit_events_default", stale: null }]);
  await assert.rejects(db.query("DELETE FROM attendance_audit_events_default WHERE id = $1", [id]), /immutable/);
  await db.exec("DROP VIEW default_reference");
});

test("partition maintenance rejects invalid dates and unrelated table name collisions atomically", async () => {
  await assert.rejects(db.query("SELECT meodesk_private.ensure_attendance_audit_month(NULL)"), /finite partition month/);
  await db.exec("CREATE TABLE attendance_audit_events_y2088m01 (id int)");
  await assert.rejects(db.query("SELECT meodesk_private.ensure_attendance_audit_month('2088-01-01')"), /unrelated table/);
  assert.equal((await db.query("SELECT * FROM attendance_audit_events_y2088m01")).rows.length, 0);
});
