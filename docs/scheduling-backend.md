# Scheduling backend (UC07 / UC08)

Implemented API paths below are relative to `/api/scheduling`. They require a verified Tutor account and check ownership on every class/lesson. Calendar now loads real classes and lessons through authenticated API requests and saves creation, rescheduling, cancellation and make-ups to the backend. Reload reads the saved records; the production page no longer seeds sample lessons. The existing UI layout is preserved, with make-ups restricted to one learner in a Private class.

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/lessons?from=2090-01-01&to=2090-02-01` | Lessons with participants, plus open tutor availability. Local date bounds are inclusive/exclusive, maximum 366 days. |
| GET | `/lessons/:id/history` | Tutor-owned creation/change events, timestamps and saved before/after records. |
| POST | `/classes/:id/preview` | Expand proposed schedule and return `items` and tutor `conflicts`; no writes. |
| POST | `/classes/:id/lessons` | Recheck conflicts and atomically save the schedule. Flexible Private creates open slots without bookings. |
| POST | `/lessons/:id/reschedule` | Move one occurrence or this and future occurrences of the original series. |
| POST | `/lessons/:id/cancel` | Mark selected upcoming occurrences CANCELLED; preserve records. |
| POST | `/lessons/:id/make-up` | Create a private lesson with one participant linked to a recorded absence. |

Schedule/preview body:

```json
{
  "date": "2090-01-02",
  "start": "16:00",
  "end": "17:30",
  "weekdays": [1, 3],
  "count": 12,
  "requestId": "842ecf24-6a5f-455c-a419-c58c50b5f989"
}
```

Times and dates are in Asia/Ho_Chi_Minh. Weekdays are Monday=1 through Sunday=7. Omit weekdays/count for one lesson. For recurrence, provide exactly one of `count` (1–104 total occurrences across all weekdays) or `until` (inclusive YYYY-MM-DD, within 731 days of start). Preview does not require requestId. A course must generate exactly its configured total session count; a workshop has one event. New fixed rosters use inclusive enrollment start/end dates. Per-lesson policies freeze the configured class rate for each new participant; moving a retained participant preserves their existing snapshot.

For per-lesson policies, the price comes from `pricing_terms` on the local date of the lesson. An active enrollment override takes precedence over the class default. A missing price for a new participant returns `409 NO_PRICING`. Existing participants retain their snapshots when rescheduled.

Reschedule body:

```json
{
  "startsAt": "2090-01-03T16:00:00+07:00",
  "endsAt": "2090-01-03T17:30:00+07:00",
  "scope": "future",
  "reason": "Tutor unavailable",
  "requestId": "486bd985-087d-40b6-8b0b-2c705889319c"
}
```

`scope` defaults to `one`. `future` shifts subsequent scheduled occurrences by the same time delta and applies the new duration. Series created by this API group all selected weekdays through their original creation event. A legacy schedule without a creation event uses its recurringScheduleId. Cancel accepts `scope`, a nonblank `reason` (maximum 2000 characters), and `requestId`. Completed/past/cancelled lessons and read-only classes cannot be changed. A roster removal with saved finance/make-up references returns RECORD_IN_USE.

Make-up accepts `startsAt`, `endsAt`, `participantId` (the original absent participant, not a student display name), `fee` (`included` or `additional`), optional `amount`, and `requestId`. It must be a later date and upcoming time, from an existing private-class absence. At most one noncancelled replacement is allowed per absence. Included lessons persist billabilityOverride=false and no additional charge. Additional lessons persist billabilityOverride=true and the positive integer VND unit amount; for hourly tuition this is the hourly rate. Creation performs no billing, payment or prepaid-ledger write.

Every confirmed mutation requires a client-generated UUID requestId, reused on transport retry. Replay returns the saved result; changing the action/input with the same ID returns 409 IDEMPOTENCY_CONFLICT. Serializable transactions and the existing tutor lesson exclusion constraint protect concurrent writes. Conflicts include tutor lessons across all classes, open availability, and proposed occurrences; touching endpoints do not overlap.

Source changes and their notification intent/history commit together. Each linked affected account receives one notification per action, including a recurring batch. Delivery happens after commit and cannot roll back a saved lesson. Replaying a request retries pending delivery; an unattended outbox worker is not part of this change.

## Review findings and remaining integration

- UC08 permits make-ups for Fixed Private and Flexible Private only, with one learner. The UI now hides the make-up action for non-Private classes and limits selection to one learner. Preview and API validation also reject group/multiple-learner requests.
- The checked-in `check_participant` SQL trigger requires unit_rate_snapshot only for PER_SCHEDULED_SESSION, PER_ATTENDED_SESSION, HOURLY and PER_BOOKED_SESSION. The later PER_SESSION migration never updated that trigger. A PER_SESSION fixed schedule cannot safely freeze its rate; this API returns 409 DATABASE_RULE_CONFLICT. Flexible availability remains valid because it creates no participants.
- The same trigger forbids storing an additional make-up rate for FIXED_MONTHLY/PER_SESSION. By the user decision, make-ups for those policies are included-only: Charge separately is disabled with an explanation, frontend preview rejects additional fees, and the backend returns 409 INVALID_STATE for a forged additional-fee request. Included make-ups store a null rate and billabilityOverride=false. No trigger or schema change is required for these make-ups.
- Student booking uses scheduling events to map tutor-owned slots to their Flexible Private class. Unverified slots stay hidden.
- `docs/api-contract.md` still describes an older single-student model and calls group/recurring/notifications future work. This document describes the implemented scheduling endpoints; UC07/UC08 are the behavior reference for this change.
- See the student booking API for UC18. The backend cannot infer source absence or enrollments from the UI's sample names. Existing database fixtures must supply real IDs and attendance.

## Validation

Backend tests live in `backend/src/tests/scheduling-plan.test.ts` and `scheduling-service.test.ts`, as required by `docs/test/about-test-artifacts.md`. They use injected persistence/authentication and local HTTP servers; they never connect to or migrate a database. Run `npm run test -w backend`, `npm run build -w backend`, and `npm run lint -w backend`. Real PostgreSQL trigger, exclusion and read-back behavior have now been verified using the explicit rollback-only smoke below. Simultaneous independent request races remain covered by Serializable retries and unit tests, rather than this single-transaction smoke. Prisma client generation is local code generation only.

Frontend regression tests are in `frontend/tests/scheduling.test.tsx`. `frontend/tests/calendar-api-integration.test.tsx` exercises the real Calendar page, frontend service and HTTP request/response contract against an in-memory server fixture: create, unmount/remount, reschedule, cancel, retry with a stable request ID, real class selection, and absence participant mapping. This verifies reload behavior without writing to a real database. Run `npm run test -w frontend`. Previously unsaved demo edits existed only in the browser's React state and cannot be recovered after a reload.

Recurring creation uses one enrollment-window query and batch inserts for recurring patterns, lessons, and participants (availability is batched too). The transaction sets maxWait=10s and timeout=60s explicitly; the previous Prisma 5s default expired on eight remote-database occurrences. The reported Calculus 1A request was reproduced as P2028 at roughly 5.6s, then verified after batching at roughly 2.4s with all eight lessons generated. Both diagnostic transactions were forcibly rolled back, and before/after persisted lesson counts were unchanged. Create preview now checks the server before showing the confirmation screen.

Run `npm run test:scheduling:db -w backend` to execute `backend/src/tests/scheduling-db-smoke.ts` explicitly (it is not part of the default unit suite). It uses the existing Calculus 1A tutor only as the identity owner, creates isolated fixture classes/students/enrollments, then proves recurring create/replay/read, conflict rejection, one/future reschedule, one/future cancel, included monthly/private make-up, additional hourly/private make-up, history, and no bill/ledger writes. It forces deferred constraints to run and rolls back every fixture and action, then checks that no fixture class remains. The script never runs migration or deploy.

A further UI fix separates a completed lesson from an archived/completed class: a completed private lesson with a recorded absence still offers Make-up, while Reschedule and Cancel remain unavailable. The earlier [unexecuted trigger proposal](scheduling-pricing-proposal.md) is superseded for make-up fees. PER_SESSION fixed lesson creation still has the independent rate-snapshot limitation described above; making make-ups included-only does not change that rule.

Calendar navigation now preserves its selected date and week/month/year mode in the URL (`calendarDate`, `calendarView`), so reload does not jump back to today and hide a newly scheduled future lesson. These parameters store view preferences only; lessons are still loaded from the backend/database. A read-only inspection of Calculus 1A confirmed 16 persisted sessions: 2 scheduled and 14 cancelled at inspection time. Cancelled lessons remain in the agenda but are intentionally omitted from the weekly teaching grid.

## Flexible Private availability

In Classes or Calendar, add a row for each time and turn on Repeat weekly independently for any row. Each repeating row has its own weekdays and either an occurrence count or an inclusive end date. Class capacity is null because each slot independently accepts one booking. Creating availability leaves the roster empty.

The first row uses the top-level date, start, end and optional recurrence fields. Send other slots in the same request to create or preview a schedule. The same fields work inside a class save's schedule object.

```json
{
  "date": "2030-05-04", "start": "09:00", "end": "10:30",
  "additionalSlots": [
    { "date": "2030-05-04", "start": "14:00", "end": "15:00", "weekdays": [6], "count": 4 },
    { "date": "2030-05-12", "start": "18:00", "end": "18:45" }
  ]
}
```

Include a requestId for writes. The maximum is 104 slots per request after expanding all rows. Times are in Vietnam time. Adjacent slots are valid. Overlaps within the batch or with the tutor's existing schedule prevent the entire write. Omit additionalSlots when moving one existing slot.
