# Query indexes and monthly attendance audit partitions

Prepared 2027-01-03. These repository changes have **not been applied to the deployed database**. They add one consolidated migration, `20270103000000_query_indexes_and_audit_partitions`, after the existing 17 (18 total). The earlier [database-readiness audit](database-readiness.md) describes the pre-change database, not the schema after this release.

## Indexes

| Index | Intended access path |
| --- | --- |
| `bills_enrollment_issue_history (enrollment_id, issued_at DESC, id DESC)` | Enrollment-scoped issue-date ranges/history; dashboard issue-date filtering after enrollment ownership joins |
| `bill_items_latest_prepaid_package (enrollment_id, created_at DESC, id DESC) WHERE item_type = 'PREPAID_PACKAGE'` | Latest package claim, including paid/voided history needed for replay protection |
| `notifications_active_history (recipient_user_id, created_at DESC, id DESC) WHERE deleted_at IS NULL` | Non-deleted notification pagination, including both read and unread records |

All three standard `CREATE INDEX` statements and the audit replacement run in one explicit transaction. `CONCURRENTLY` cannot run inside that transaction ([PostgreSQL index requirements](https://www.postgresql.org/docs/17/sql-createindex.html)). Index builds block writes to bills, bill items and notifications, and those locks remain until COMMIT, including throughout the audit copy. The indexes are built before taking the audit ACCESS EXCLUSIVE lock. Any failure rolls back all three indexes and the audit replacement together. Existing indexes and financial unique-claim constraints remain unchanged. The bill index is represented in Prisma; the two partial indexes follow the project's existing SQL-only convention and are documented beside their models. No Prisma preview feature was enabled.

These are query-aligned indexes, not a production latency benchmark. The global billing list can still need a sort across enrollments. Verify actual prepared-query plans and write overhead after deployment.

## Audit storage and identity

The consolidated migration replaces the audit heap with `PARTITION BY RANGE (changed_at)` in the same transaction as the index builds. It preserves event IDs, timestamps, statuses, participants, lessons and actors. Historical rows are copied before installing the validating INSERT trigger on the replacement: an old event's new status need not equal the participant's current status after subsequent corrections.

The primary key becomes **`(id, changed_at)`**, as required for uniqueness on a time-partitioned PostgreSQL table ([partition limitations](https://www.postgresql.org/docs/17/ddl-partitioning.html#DDL-PARTITIONING-DECLARATIVE-LIMITATIONS)). UUIDs are still generated with `gen_random_uuid()`, but the database no longer enforces UUID-only uniqueness across different timestamps. There are no incoming application foreign keys or production UUID-only unique lookups on this table. Prisma single-record selectors now use `id_changedAt`; the explicit audit integration test was updated accordingly. There are no changes to attendance API payloads or service business rules.

Partitions use UTC calendar months and half-open bounds: the first instant of a month is included and the first instant of the next month is excluded. For example, `attendance_audit_events_y2027m01` covers January 2027 UTC. This is audit-maintenance time, distinct from the existing Vietnam-local lesson and billing reporting periods; those queries/rules are unchanged.

The migration creates:

- A monthly partition for each represented historical month, without creating empty intervening years.
- The previous UTC month, current month, and twelve future months.
- `attendance_audit_events_default`, which accepts out-of-horizon timestamps rather than breaking an attendance transaction if maintenance is delayed. Infinite/out-of-range imported timestamps stay there.

Both existing history indexes remain on the parent and are propagated to children. The validating INSERT trigger and immutable UPDATE/DELETE trigger are installed on the parent and cloned onto existing/future children. All relations have RLS enabled, and browser roles retain no direct privileges. The original table owner and effective non-browser grants are copied to the parent and children. Maintenance helper functions are security-invoker functions with execution revoked from PUBLIC, `anon`, `authenticated` and `service_role`; use the table-owning migration identity.

The replacement fails before proceeding if the old table has incoming foreign keys or unexpected custom policies/triggers. Unexpected dependencies on the old table also cause its final `DROP TABLE` to fail under RESTRICT, rolling back the entire replacement. Do not add CASCADE to work around such a failure.

## Deployment procedure

Follow the existing [manual migration procedure](deployment.md) and backup/approval rules. No application startup hook, automatic production deployment, backend worker or scheduler was added.

1. Confirm a usable backup/recovery point and review the one pending migration against the deployed schema. Verify free disk capacity for the audit copy and rebuilt indexes. Test on a disposable copy with representative data before scheduling the live operation.
2. Use `NODE_ENV=production` and a dedicated, certificate-verified direct/session connection in `DATABASE_MIGRATION_URL`. Do not use runtime `DATABASE_URL`, transaction pooling or browser/service-role credentials for operator DDL. Keep credentials outside Git and shell transcripts.
3. Run `npm run db:status -w backend`. Pause application writers, including attendance, billing and notification writers, for the consolidated migration's maintenance window. The standard index builds block writes to their tables until the transaction commits. The audit replacement takes an ACCESS EXCLUSIVE lock while copying data, rebuilding audit indexes and validating constraints; this is not a zero-downtime operation.
4. Run the existing `npm run db:deploy:production -w backend`. The single migration has an explicit transaction, a five-second lock-acquisition timeout and a fifteen-minute per-statement timeout. Contention or validation failure aborts rather than silently discarding rows.
5. Verify migration status, preserved row totals/history, the three new index definitions/validity, partition bounds, parent/child triggers, foreign keys, owner/grants and RLS. Generate/deploy the matching Prisma client through the existing build process. Resume writers and verify attendance save/correction and history retention.

If any statement fails, PostgreSQL rolls back the index builds and audit replacement together. Prisma can still record a failed migration. An operator must inspect the database and migration status before choosing reviewed recovery steps; there is no automated drop/resolve/retry shortcut in this change.

There is no automatic down migration. Once new events are accepted, rolling back application code must retain the partitioned audit data. Any conversion back to a heap requires a separately reviewed data-preserving migration and matching Prisma identity change.

## Monthly maintenance

Arrange an owner-run task during a quiet period, at least monthly:

```text
npm run db:partitions:ensure -w backend
```

It uses the same explicit production/migration-connection validation as the deployment wrapper. `AUDIT_PARTITION_MONTHS_AHEAD` defaults to 12 and accepts integers from 1 through 24. It does not read `.env`, fall back to `DATABASE_URL`, start the app/notification worker, or print connection strings or event contents.

The command uses one transaction with a five-second lock timeout and five-minute per-statement timeout. It catches up finite months represented in DEFAULT first, then ensures the rolling horizon. A backlog of more than 24 distinct months aborts before DDL; review and process explicit owner-invoked monthly batches using `meodesk_private.ensure_attendance_audit_month(date)` before resuming automatic maintenance. The summary reports only the number of partitions and remaining DEFAULT rows. Remaining rows warrant inspection, particularly infinite/out-of-range dates or newly imported backdated history.

If DEFAULT already contains a target month's records, the helper locks the parent/default, copies that month and the remainder into detached replacement relations, validates row counts, then attaches them atomically. It copies before attachment so historical context triggers do not reject already validated history. Parent triggers/FKs/indexes are attached to the replacement children, with owner/grants/RLS restored. No live audit trigger is disabled, and event values are unchanged. Unexpected dependencies prevent the old DEFAULT relation from being dropped and roll back the maintenance transaction.

This task creates/redistributes partitions only. It never purges history or automatically detaches old months. Archival/removal requires an explicit retention decision, backup, dependency review and separate authorization. Date-bounded audit queries can prune partitions; a complete history lookup without `changed_at` bounds can still visit all partitions.

## Verification

The new `database-partitions.test.ts` executes the original audit migration and the consolidated SQL migration in an isolated, in-memory PostgreSQL 17.5 engine (PGlite). It never opens a network/database URL or imports the application's Prisma connection. Its fixtures reproduce the relevant referenced columns/relations; it is not a full Supabase environment or a live migration rehearsal.

Ten PostgreSQL tests cover consolidated index definitions/validity; rollback of all three indexes with a blocked table replacement; exact historical row preservation; composite identity; RLS/grants/triggers/indexes; insert validation/FKs/immutability; DEFAULT fallback and redistribution after later corrections; UTC boundary routing/idempotency; partition pruning; rejection of invalid maintenance inputs/name collisions; and rollback of a blocked DEFAULT replacement. Four operator-command tests cover credential/horizon validation, bounded transactions and catch-up, rollback/connection closure, and oversized-backlog rejection.

| Check | Result |
| --- | --- |
| Backend tests | 297 passed, one existing conditional database messaging test skipped (298 total); includes all ten embedded PostgreSQL migration tests |
| Frontend tests (`--maxWorkers=4`) | 46 unit tests and 453 component/integration tests in 51 files passed |
| Script tests | Twelve passed, including four partition-maintenance command tests |
| Repository lint | Scripts, frontend and backend passed |
| Prisma client generation | Passed with Prisma 7.10.1 and the composite audit primary key |
| Backend TypeScript (`tsc --noEmit`) | Passed, including the updated explicit audit integration test |
| Production build | Frontend email/type/Vite build, Prisma generation and backend TypeScript build passed |
| `git diff --check` | Passed |

Total: **808 passing tests and one existing conditional database skip**. The frontend build retains the existing large-chunk warning. The ten new SQL tests are run automatically by the normal backend test command and need no Docker daemon or external database. The separate Supabase/disposable-cluster integration probes were not executed.

Live lock duration, production query latency and multi-connection contention remain unmeasured. No migrations, maintenance jobs, production database writes or application deployments were performed against the deployed database.
