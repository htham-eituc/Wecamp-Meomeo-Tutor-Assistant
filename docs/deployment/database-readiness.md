# Shared Supabase deployment readiness

Audit date: 2027-01-01, Asia/Saigon. Release inspected: `f2786ed2238a13b150ca51b6e5d20dcc68744212` on `feat/deploy`.

**The existing database was compatible with the inspected application schema. No migration or baseline was needed at that SHA. Backup confirmation, migration-history privilege review and connection setup remain release prerequisites. The later Render Free configuration removes the pre-deploy hook; future database changes run manually only after explicit approval.**

Development and the deployed capstone will use the same Supabase project, as requested. A deployment or development write affects the same data. There is no separate staging/production Supabase project in this plan.

## What was executed

- Inspected all 17 `backend/prisma/migrations/*/migration.sql` files, `migration_lock.toml`, `backend/prisma.config.ts`, `scripts/migrate-production.mjs`, package migration commands and `render.yaml`.
- Read PostgreSQL catalogs and aggregate consistency counts inside explicit repeatable-read, **READ ONLY** transactions. The server confirmed `transaction_read_only=on`.
- Used certificate-verified TLS 1.3 to the session pooler. Credentials stayed in the existing local environment and were not printed or committed.
- Ran the actual `npm run db:status -w backend` script with Prisma 7.10.1, isolated Linux Node 26.15.1 and the matching schema engine. It exited **0**:

  ```text
  17 migrations found in prisma/migrations
  Database schema is up to date!
  ```

- Ran read-only Prisma schema comparisons and independently compared application fields/indexes/foreign keys against the live catalog.

No migrations, seeds, resets, baselines, grants/revokes, application servers, restores or production deployments were run. No backup containing application data was created. Audit artifacts and temporary tooling are in the ignored `.npm-cache` directory; the checked-in report contains no connection passwords or student records.

## Migration history and compatibility

| Check | Observed result |
| --- | --- |
| PostgreSQL | 17.12 |
| Local migration files / live migration records | 17 / 17 |
| Pending, failed, rolled-back migration records | None |
| Applied migrations missing from this checkout | None |
| Applied-file checksums | All 17 match, allowing normal LF/CRLF differences |
| Application tables | All 23 present; `_prisma_migrations` is an additional metadata table |
| Application scalar columns | All 219 match type, nullability and defaults; declared lengths/time/numeric precision also checked |
| Prisma primary/unique/ordinary index specifications | All 68 present |
| Application-model foreign keys | All 44 match referenced columns and RESTRICT actions |
| Migration-declared indexes / explicitly named constraints | All 53 / 103 present |
| Database indexes / constraints | All 82 indexes valid/ready; all 115 constraints validated |
| Custom triggers | All 42 present and enabled |
| Application SQL functions | All 24 latest committed function bodies match; inspected language, volatility, search path and security attributes |
| Row level security | Enabled on every application table and the migration-history table |
| Direct browser access to application tables | No `anon`/`authenticated` table grants found on the 23 application tables |
| Private function schema | Neither browser role has schema USAGE |
| Aggregate consistency checks | Zero inconsistent bill totals/payments, negative prepaid balances, paid packages missing credit, or incompatible participant rate snapshots |

The latest applied migration is `20261231000100_prepaid_package_billing`, completed at `2026-12-31T16:39:00.856Z`. History contains some migrations applied after newer-named files; all are now present and checksum-matched. Do not replay them to change their historical order.

These are schema/aggregate checks, not write-path or browser acceptance tests. No claim is made that every historical business record or authenticated application flow was tested.

## Drift findings and comparison limitations

No missing/changed application column, supported index, foreign key or checked function body was found.

The ordinary Prisma datasource-to-model diff returned **P4002** because the intentional SQL-only `public.app_users → auth.users` foreign key crosses into Supabase's managed Auth schema. This is not a missing application table. A temporary, local-only inspection config included both `public` and `auth`; that diff completed with exit **2** and listed the Auth tables/enums absent from the application-only Prisma model plus that intentional foreign key. It found no other application-table changes. **This output is not a repair plan: never drop Supabase Auth objects or remove the Auth foreign key to make a diff empty.** The committed Prisma configuration and database were not changed for this inspection.

The independent catalog comparison above checks the application schema without treating Supabase's managed schemas as application migrations. Prisma does not fully describe the custom checks, triggers, exclusion constraints, RLS and Storage policies; these were inspected separately rather than assuming a clean migration-history result covers them.

Three enum label orders differ from the textual order in `schema.prisma`: `tuition_policy`, `prepaid_ledger_reason` and `conversation_kind`. The sets of labels match exactly and the live order follows the committed enum-add migrations. No enum recreation is needed for this release. PostgreSQL enum sorting can depend on this order; do not introduce code that assumes the Prisma declaration order is the database order.

Existing auxiliary setup outside the Prisma migration files includes the `class-covers` bucket and its three Storage policies, plus public `health_check` and `rls_auto_enable` functions. The bucket is used by the frontend and is present with a 2 MiB image limit. These objects should be preserved/documented, not removed as unexpected tables or functions. `avatars` is public with a 1 MiB limit; `chat-images` is private with a 5 MiB image limit. The four committed avatar/chat policies are present.

### Migration-history permissions requiring review

Both `anon` and `authenticated` have effective **TRUNCATE, TRIGGER and REFERENCES** privileges on `public._prisma_migrations`, despite having no SELECT/INSERT/UPDATE/DELETE privilege. RLS is enabled, but RLS does not protect a SQL TRUNCATE operation.

This is a PostgreSQL privilege finding, not proof that the public REST API exposes a truncate endpoint. Nevertheless, browser roles do not need these privileges on migration history. Recommend an approved, narrowly scoped privilege cleanup before public release, followed by the same read-only privilege/status checks. **No privileges were changed.** This is outside the existing 17 migrations, and `migrate deploy` will not repair it automatically.

## SQL review: every file

All files below are **already applied**. Risks describe replay or future maintenance, not pending work to execute now.

| Migration | SQL effects and review notes |
| --- | --- |
| `20261216_init_meodesk` | Creates enums, 22 original application tables, indexes, foreign keys, checks, exclusions, private functions/triggers and RLS/revokes. Explicit transaction. Intended for an empty Supabase project; replay against this populated database would conflict. |
| `20261218_add_per_session_policy` | Adds enum label and required `classes.tuition_amount` with zero default. Additive, but takes schema locks and introduces defaults for existing records. |
| `20261219_invitation_correction_request` | Adds enum label and nullable correction note. No explicit transaction around the file. |
| `20261219_student_email` | Adds nullable email column; no data removal. |
| `20261220000000_backfill_class_pricing_terms` | Inserts initial pricing terms from current class prices using the application date at execution. Changes business data; cannot reconstruct historical prices. Explicit transaction. |
| `20261225000000_add_image_storage_buckets` | Inserts missing buckets, verifies visibility, creates restrictive and avatar policies. Alters access control; preserves existing objects. Explicit transaction. |
| `20261226000000_limit_chat_image_uploads` | Updates private bucket size/MIME settings and fails if the expected bucket is absent. Explicit transaction. |
| `20261227000000_align_tuition_billing_policies` | Drops/replaces a class CHECK, replaces attendance/prepaid/billing guard functions, adds void-reason CHECK. Requires existing data to satisfy new rules; locking/validation and future write behavior change. Explicit transaction. |
| `20261227000001_notification_deletion` | Adds nullable soft-delete timestamp. |
| `20261227000002_welcome_notifications` | Creates functions/trigger and invokes a write-producing function for every existing account, inserting welcome outbox/notification records. Not a read-only SELECT despite its final syntax. No explicit whole-file transaction. |
| `20261227091750_add_lesson_participant_note_updated_at` | Adds nullable timestamp. |
| `20261228000000_add_enrollment_participation_cutoff_and_cancellation` | Adds nullable timestamps; drops/rebuilds the enrollment exclusion constraint to exclude cancelled rows. Locks/revalidates existing table. Explicit transaction. |
| `20261229000000_add_attendance_audit_events` | Creates audit table, indexes, validating/immutable triggers and RLS/revokes. Explicit transaction. |
| `20261229000000_group_messaging` | Adds enum label/name column and drops/replaces conversation CHECK. Enum addition and subsequent use require attention to transaction boundaries if ever reproducing a fresh installation. Not replayed here. |
| `20261229000002_message_full_text_search` | Creates immutable normalization function and non-concurrent GIN expression index. Index creation can block writes and consume resources on larger datasets. |
| `20261231000000_add_prepaid_package_enums` | Adds three enum labels in a separate file before their use in the next migration. Enum removal is not a simple rollback. |
| `20261231000100_prepaid_package_billing` | Adds package columns/FK/uniqueness; drops/replaces CHECK constraints and financial guard functions; creates payment-credit trigger. No bulk payment backfill is executed, but subsequent payments can create ledger credit. Explicit transaction. |

No top-level `DROP TABLE`, `DROP COLUMN`, `DROP SCHEMA`, `TRUNCATE` or `DELETE FROM` statement was found in the migration files. That does not make all migrations harmless: backfills, access changes, blocking indexes and trigger changes above are real mutations. Never rerun these files manually or edit already-applied SQL to match a new design.

## Migration handling after the Render Free adaptation

The original audit inspected a Blueprint that automatically ran this command:

```sh
npm run db:deploy:production -w backend
```

That pre-deploy entry has now been **removed** because Free web services do not support it. Build and start do not apply migrations. The wrapper remains a manual operator tool: it checks `NODE_ENV=production`, requires `DATABASE_MIGRATION_URL`, rejects the common transaction-pooler configuration, and runs **`prisma migrate deploy`**. It does not itself validate backups or obtain approval.

For the exact audited release and this same database, the expected migration plan is **empty**: it should not replay these 17 files or change application schema/data. This expectation is not proof from an executed deploy command; that command was deliberately not run. A different URL, added migration, changed history or newer release invalidates this conclusion.

At audit time `DATABASE_MIGRATION_URL` was absent from the local environment. Under the Free plan it belongs only in the authorized operator's environment for an approved manual migration, never in Render or GitHub Actions. It points to the **same existing project**, using a direct/session-pooler connection. The audited connection was the session pooler on port 5432.

Before creating the Blueprint:

1. Confirm and record a usable backup/recovery point and its restore procedure below.
2. Review the migration-history privilege finding and approve any desired cleanup separately.
3. Verify the Render runtime URL points to this existing project; rerun read-only status from the operator's workstation at the release SHA just before launch.
4. For a schema-changing release, pause releases and follow the approved manual migration procedure in [deployment.md](deployment.md). The first Blueprint deployment can start the application immediately; database readiness must be settled beforehand.

The earlier status-only pre-deploy suggestion is superseded: **no pre-deploy command is configured on Free**. Status is an operator check before release. A normal `/health` SELECT does not prove the release's migrations are applied. No migration script or database object was executed/modified as part of the hosting adaptation.

Starting the backend itself also starts the notification worker, which can write existing outbox/notification data. A deployment is not a read-only database check even when its migration plan is empty.

## Required backup and shared-project operating procedures

Backup availability, subscription plan, last successful recovery point and restore usability could not be verified through the database catalog credentials. No current backup should be assumed from this report. Supabase documents manual exports for Free projects and that database backups exclude Storage file contents. [Supabase backup documentation](https://supabase.com/docs/guides/platform/backups).

Before release, designate one backup/release owner and:

- Confirm the project's actual Dashboard backup/PITR availability and capture a fresh recovery point before any approved schema change. Keep an encrypted, access-controlled copy off the laptop/project where possible, recording timestamp, release SHA, checksums and recovery owner.
- Cover application data and `public._prisma_migrations`; custom `meodesk_private` functions; tables, indexes, constraints, triggers, RLS, roles/grants and bucket/policy configuration. Preserve Auth account/session data needed for this application's `auth.users` FK. Verify the selected export includes each required schema/data category rather than assuming a default schema dump does.
- Export or otherwise back up the actual Storage objects separately: the audit counted five avatar objects, five chat-image objects and two class-cover objects. Retain an object-path/checksum manifest privately. Database metadata alone cannot recover deleted file bytes.
- Record Supabase Auth redirect/OAuth/SMTP configuration and deployment environment references securely; a database dump does not reproduce provider settings or API credentials. Supabase's default CLI schema dump omits managed schemas, so account for custom Auth/Storage objects and policies explicitly. [Supabase CLI backup/restore guide](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore).
- Rehearse recovery in a disposable **local Supabase/PostgreSQL environment** compatible with the managed schemas, rather than creating a second cloud project. Do not test restoration against the shared project. Restore rehearsal was not performed here.
- Coordinate a maintenance/write-freeze window across development sessions and the deployed backend for any future approved migration or restore. A shared project has no development data isolation, and recovery would affect both uses and potentially lose writes after the chosen recovery point.

Once the project is deployed, treat the shared database as live: do not run `migrate dev`, `db push`, reset, seed, fixture-writing tests, `migrate resolve` or ad hoc DDL against it without explicit review and approval. Use read-only status/catalog inspection by default. Keep automated CI on fake/unreachable database values, as currently configured. Frontend previews are not an isolated data environment merely because their URLs differ.

**Final decision: application schema compatible; no migration/baseline required. Operational deployment approval remains conditional on backup confirmation, connection setup and the privilege review. Nothing in this audit authorizes a database mutation.**
