# WM-54 attendance history and integration checks

## Monthly audit storage (2027-01-03 migration)

The pending monthly partition migration preserves existing events and keeps the status-validation and immutable-row triggers. Audit storage uses UTC `changed_at` month ranges, a DEFAULT fallback, and composite `(id, changed_at)` identity. The owner-only maintenance command creates future partitions and safely redistributes fallback records; there is no automatic history deletion. See [indexes and audit partition rollout](deployment/indexes-and-audit-partitions.md) for the deployment lock window, permissions, Prisma selectors, maintenance and verification. This is a repository migration proposal, not confirmation that the deployed database has been changed.

## Write boundary

The authenticated tutor route passes the server profile ID to Attendance. Inside each Serializable save attempt, the service reads the owned lesson and roster, checks the submitted revision and validates all rows. It captures the persisted status before writing, with PENDING for virtual rows. After resolving participant IDs and writing prepaid consumption or reversals, the service inserts all changed statuses in one batch using the same transaction client. An aborted attempt leaves no events. A retry rebuilds the batch from a new read with the original request revision. Identical transitions can legitimately recur.

Only attendance status changes are recorded. The history contains no note, financial or delivery fields. The application is responsible for the previous mark and exactly one event per transition. The database checks that the statuses differ and that the participant, lesson, current mark and lesson owner agree. Existing participant links are immutable. Direct privileged SQL outside this service is not an attendance write API and cannot be assumed to produce history.

The private insert trigger follows the existing trigger conventions. Restrictive FKs protect the user, participant and session. The immutable trigger rejects UPDATE and DELETE. RLS has no public policies and public, anon and authenticated table privileges are revoked. Use the trusted server database identity for writes. Students and tutors have no direct history endpoint. Privileged database owners are outside this client access boundary. Do not grant client roles TRUNCATE or ownership.

## Rollout for database review

1. Apply the existing versioned baseline and Enrollment migration 20261228000000 before the audit migration 20261229000000. Test on a disposable copy before any separately authorized deployment.
2. Enrollment rebuilds an exclusion constraint under a strong table lock. Budget time for the GiST rebuild. Audit creates a new empty table with two history indexes, uses the existing attendance enum and reject_mutation function, and takes FK locks on referenced tables that can block concurrent writes during DDL. Each migration is atomic. No historical events are synthesized.
3. Generate the matching Prisma client and verify server-role insert privileges. Coordinate the writer cutover so old processes cannot continue making unaudited saves. A missing table, incompatible role or trigger failure causes changed saves to roll back.
4. Retain history on application rollback. Removing the table loses evidence. Restoring the old enrollment exclusion rule can fail once a cancelled interval overlaps a new enrollment. Review affected rows before any rollback. No automatic down migration.

## Lifecycle boundaries

Enrollment changes materialize only future, automatic, eligible participants. Date and cutoff filters preserve row identity. Outside enrollment dates a pending preparation note on a row last updated before lesson start cannot establish historical participation on its own. The timestamp belongs to the participant. Attendance preserves the pre-start participant timestamp when a mark or price changes without a note edit. The parent revision and audit still record changes. As a result participant.updatedAt alone cannot reliably date the last mark. Earlier edits and writes by other services cannot be reconstructed. When WM-74 lands, use noteUpdatedAt in Attendance, Calendar and Student Schedule, remove the participant timestamp workaround, and test null legacy timestamps and corrections. Historical marks and linked financial records remain protected.

Archive preserves past obligations and never transfers prepaid credits. The prior planned end of a shortened active enrollment cannot be reconstructed from endsOn and participationEndsAt. Billing reads the effective interval, frozen prices and recorded claims. No separate contractual end is used by current calculations. Confirm reporting requirements before adding a planned-end field or change history. The original dates of cancelled future enrollments remain intact.

### Make-ups after natural expiry

Regular participation still requires inclusive Vietnam enrollment dates. Scheduling checks that the original mark was ABSENT, that its lesson ended without cancellation on an eligible date and that the proposed Vietnam day is later. Archive cutoffs apply to both dates. Reads batch the linked IDs already authorized for the caller. Both participants must share the same enrollment and therefore the same student. The class and tutor must match. A make-up cannot seed another chain or have a second active target for the same absence. Selected bookings alone cannot extend membership.

Session previews look for expired enrollments with linked candidates in the requested period and reject invalid links before returning fees. Monthly, course and workshop fees never use this expansion. Included lessons consume no credit. Additional fees use the participant snapshot under existing policy, prepaid and claim protections.

Ongoing and past pending make-ups block archive. Archive cancels safe future make-ups with outbox history and blocks on reservations, invalid links, financial dependencies or recorded activity. Expired private enrollments retain their natural end and receive an exact cutoff to keep future rights closed after restoration. Historical lessons before the cutoff remain available under normal access rules.

## Reserved private lessons

Archive returns BOOKING_CONFLICT and the calendar link. A tutor can cancel a future scheduled booking in Calendar and then retry archive. The scheduling transaction checks the owner and class state, requires unmarked participants, locks only the matching closed slot by tutor, ID and exact times, and rejects financial, audit and make-up links or overlapping lessons and open slots. A changed reservation, including a mismatched time, must be reviewed. A payment on a completed lesson cannot be bypassed through cancellation.

The unique availabilitySlotId stays on the cancelled lesson. The original slot stays closed. A new open slot has the same tutor and interval and a fresh ID. The cancellation outbox result records the replacement ID and class for calendar reads. The lesson status update, replacement and outbox insert commit together. Replays of the same request return the original result. A new request for an already cancelled lesson fails. Previous cancellations are not backfilled. This preserves past links and avoids making an old booking request valid again.

The calendar API returns replacement availability for conflict checks. The tutor grid and agenda hide open slots. UC18 uses the replacement ID for new bookings. A slot has no class foreign key. Cancellation metadata connects the replacement ID to a cancelled lesson. Calendar restricts this lookup to unresolved open IDs in the requested range and the tutor's event namespace, then checks the actual cancelled private lesson and reads its class. A timestamp match or the event class alone is insufficient. Missing, ambiguous or unverifiable links yield a visible open slot with null classId. Processed events remain readable. No application purge was found. Retain these events for attribution or plan a durable mapping separately. Repeated cycles preserve every old link. The existing creation-event lookup remains tutor-wide. JSON predicates can still scan historical rows and long calendars increase query size. No index or schema change is included.

## Concurrent attendance and billing

Previously Read Committed issuance could check PRESENT and pause while a correction committed ABSENT. In reverse order billing could read the last committed PRESENT while a correction was still uncommitted. Enrollment locks alone do not protect non-prepaid attendance. Both orders previously left an active charge for an ineligible absence.

Both writers now use Serializable. Issuance reads attendance and inserts a bill item. Attendance reads active items and updates the mark. PostgreSQL can abort a transaction on the resulting read/write cycle. A second preview in the same snapshot is not a fresh concurrency check. Each retry starts a new transaction with a fresh snapshot, revalidates ownership, eligibility, prices, adjustments, pending attendance and totals, and compares against the original client revision. Enrollment locks retain ascending ID order. There are no production advisory locks or new table locks.

Issuance retries only confirmed aborts (P2034, 40001, 40P01 including adapter errors and raw-query P2010 carrying a recognized SQLSTATE), at most twice after the first attempt. Exhaustion and unique conflicts return HTTP 409 BILLING_CONFLICT. Validation and access errors, timeouts and uncertain commit outcomes are not retried. Items, adjustments and outbox records roll back with the bill. Delivery runs only after commit. A winning issue leaves an active bill protected against stale corrections. A winning correction invalidates the original preview.

Under contention the transaction may do up to three attempts. Broad previews may increase predicate conflicts, lock waits and latency. Review contention under representative load. All deployed issuance and attendance writers must use the coordinated implementation. Privileged SQL and unrelated writers using weaker isolation are outside this guarantee. Monitor conflicts and timeouts during rollout.

## Local verification

Use a new private PostgreSQL cluster only. Apply the migrations and synthetic auth/storage prerequisites. Use the test role wm54_test and database attendance_test, socket under a private /tmp/wm54-pg-XXXXXX directory, data in its data subdirectory, port 55454. Set ATTENDANCE_TEST_MODE=disposable-local and WM54_PG_DIR to that directory. Never supply an application connection. No notification workers are required. Run each explicit suite with tsx --test from the repository root.

- backend/src/tests/integration/attendance-audit.ts
- backend/src/tests/integration/enrollment-lifecycle.ts
- backend/src/tests/integration/attendance-billing-concurrency.ts

The separate attendance-concurrency.ts prepaid probe requires its own synthetic two-lesson fixture and verified loopback URL. The normal backend suite does not automatically execute these database probes.
