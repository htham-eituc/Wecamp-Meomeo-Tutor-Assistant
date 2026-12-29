# Database schema design

## Status and scope

This is the revised logical database design for MeoDesk. It covers the confirmed P0 workflow and planned P1 messaging/AI and P2 notifications. It is not a Prisma schema or database migration. No database changes are applied.

The shared workflow stays:

~~~text
Class -> LessonSession -> LessonParticipant
~~~

Five Class types control what configuration and workflow are allowed. They do not create five separate scheduling or billing systems. Once a lesson session exists, attendance, prepaid coverage, billing and payment share the same records.

## Confirmed requirements

- The app supports many independent Tutors. A Tutor is an AppUser whose role is TUTOR and owns its own Students, Classes, schedules, slots and financial records through tutor_id.
- One Tutor owns one personal workspace. Shared staff/organization behavior is not a requirement, so no Workspace table is required.
- Supabase Auth owns password, sign-in, reset, email verification and credential storage. Application tables do not contain password hashes.
- P0 roles are TUTOR and STUDENT.
- Class types are Fixed Group, Fixed Private, Flexible Private, Course and Workshop.
- One Class has one tuition policy. Price amounts are versioned, and historic session/bill snapshots are not silently changed.
- Published Classes may allow self-enrollment. Tutors may manage Student profiles before an account exists and invite an account later.
- A Flexible Private booking creates one LessonSession and exactly one LessonParticipant. There is no separate Booking table.
- Prepaid sessions are an independent usage ledger, not package purchasing and not a tuition policy.
- Payments are manual, offline, full payments only. Partial payment is out of scope.
- Bill adjustments require an amount and description.
- P1 includes private/class messages, image attachments and AI reply composition. P2 includes in-app notifications.

## Team decisions — confirmed and remaining

### Confirmed by PO

1. **Prepaid for Fixed Private:** Yes — prepaid session tracking is available for both Fixed Private and Flexible Private Enrollments.
2. **Group class make-up:** No — Group classes do not offer make-up. Make-up is restricted to Fixed Private and Flexible Private.
3. **Booking cancellation deadline:** 2 hours before the lesson start time. Free cancellation reopens the slot; late cancellation or no-show is billable per tuition policy.
4. **Per-session UI for billable/excused:** No separate UI needed. Uses existing attendance statuses: Absent = excused (not billed), No-show = billable.
5. **Make-up included vs additional:** Stored on the lesson record as a `makeup_type` field (`included` or `additional`). Tutor picks at make-up creation; tuition calculation auto-excludes included make-ups.

### Still required

1. Invitation acceptance currently grants access to a Tutor-owned Student profile and therefore all active Classes of that Student under that Tutor. If it must grant only one Class, Invitation must target Enrollment instead.
2. A direct registrant chooses Tutor or Student. Public Class and invitation registration choose Student. A Student without enrollment sees a browse/empty portal. One account having both roles is out of scope.
3. Proposed capacity: Fixed Private is exactly one; Flexible Private has one Student per slot but many enrolled Students, so it has no Class-wide capacity; Fixed Group, Course and Workshop can be limited or unlimited.
4. Proposed monthly price anchor: select the term active on max(first day of month, enrollment start date). A mid-month rate change applies next month unless proration is explicitly approved.
5. Future sessions already generated keep their frozen unit rate. A Tutor may explicitly reprice only future, unbilled participants; a rate change never does this implicitly.
6. Proposed hourly calculation rounds half up to the nearest VND: floor((hourly rate x minutes + 30) / 60). The team may instead require rounding to the nearest 1,000 VND.
7. Proposed prepaid rule: a Student with zero balance can still attend and be billed normally. The team may instead choose to block this.
8. The product must decide whether a Student whose enrollment ended may read prior class-thread messages. Recommended default: no, while Tutor history remains.
9. credential_summary is enough for a free-text tutor achievement section. Add a separate achievement table only if the UI needs multiple editable/reordered achievement cards.
10. Materials, exercises and submissions have no detailed lifecycle/use cases, so this schema does not invent their tables.
11. AppUser has no phone field yet. students.phone is a Tutor-managed learner contact. Add account phone only after a distinct account-contact use case is confirmed; it must not be silently synchronized with students.phone.

## Multiple Tutors without Workspace

Minh and Lan are separate AppUser rows with role TUTOR. Each owns many Classes and Tutor-owned Student profiles. One Student account may have StudentAccess to one Minh-owned Student profile and another Lan-owned profile. Checked ownership constraints isolate records.

A Workspace/Organization table is only needed when several Tutor/staff accounts jointly own the same Classes and Students. That is not confirmed.

## Entity relationship diagram

~~~mermaid
erDiagram
  APP_USER ||--o{ STUDENT : tutor_owns
  APP_USER ||--o{ CLASS : tutor_owns
  APP_USER ||--o{ TUTOR_AVAILABILITY_SLOT : publishes
  APP_USER ||--o{ STUDENT_ACCESS : receives
  STUDENT ||--o{ STUDENT_ACCESS : has
  STUDENT ||--o{ INVITATION : has
  STUDENT ||--o{ ENROLLMENT : has

  CLASS ||--o{ PRICING_TERM : prices
  APP_USER ||--o{ PRICING_TERM : creates
  CLASS ||--o{ ENROLLMENT : contains
  CLASS ||--o{ RECURRING_SCHEDULE : configures
  CLASS ||--o{ LESSON_SESSION : has
  RECURRING_SCHEDULE o|--o{ LESSON_SESSION : optionally_generates
  TUTOR_AVAILABILITY_SLOT o|--o| LESSON_SESSION : optionally_sources
  ENROLLMENT ||--o{ PRICING_TERM : overrides

  ENROLLMENT ||--o{ LESSON_PARTICIPANT : joins
  LESSON_SESSION ||--o{ LESSON_PARTICIPANT : contains
  LESSON_PARTICIPANT o|--o{ LESSON_PARTICIPANT : is_original_for
  ENROLLMENT ||--o{ PREPAID_SESSION_LEDGER : has
  LESSON_PARTICIPANT o|--o{ PREPAID_SESSION_LEDGER : consumes

  ENROLLMENT ||--o{ BILL : receives
  BILL ||--|{ BILL_ITEM : contains
  LESSON_PARTICIPANT o|--o{ BILL_ITEM : may_source
  BILL ||--o{ BILL_ADJUSTMENT : has
  APP_USER ||--o{ BILL_ADJUSTMENT : creates
  BILL ||--o| PAYMENT : is_fully_paid_by

  CLASS o|--o| CONVERSATION : may_have
  CONVERSATION ||--o{ CONVERSATION_MEMBER : has
  APP_USER ||--o{ CONVERSATION_MEMBER : joins
  CONVERSATION ||--o{ MESSAGE : contains
  CONVERSATION ||--o{ MESSAGE_ATTACHMENT : stages
  APP_USER ||--o{ MESSAGE : sends
  MESSAGE o|--o{ MESSAGE_ATTACHMENT : publishes
  APP_USER ||--o{ MESSAGE_ATTACHMENT : uploads

  NOTIFICATION_OUTBOX ||--o{ NOTIFICATION : creates
  APP_USER ||--o{ NOTIFICATION : receives
~~~

The ERD does not encode conditional rules such as only a TUTOR owning Classes, a flexible slot session containing exactly one participant, or draft image visibility. Those are enforced below.

## Enums

| Enum | Values |
| --- | --- |
| user_role | TUTOR, STUDENT |
| student_status | ACTIVE, ARCHIVED |
| class_type | FIXED_GROUP, FIXED_PRIVATE, FLEXIBLE_PRIVATE, COURSE, WORKSHOP |
| class_status | DRAFT, PUBLISHED, COMPLETED, ARCHIVED |
| tuition_policy | FIXED_MONTHLY, PER_SCHEDULED_SESSION, PER_ATTENDED_SESSION, PER_SESSION, HOURLY, PER_BOOKED_SESSION, FIXED_COURSE_FEE, ONE_TIME_WORKSHOP_FEE |
| invitation_status | PENDING, ACCEPTED, EXPIRED, REVOKED |
| access_type | SELF; GUARDIAN is reserved for parent portal |
| lesson_status | SCHEDULED, COMPLETED, CANCELLED |
| roster_mode | CLASS_ROSTER, SELECTED_PARTICIPANTS |
| attendance_status | PENDING, PRESENT, ABSENT, NO_SHOW |
| prepaid_ledger_reason | OPENING_BALANCE, MANUAL_CREDIT, LESSON_CONSUMPTION, REVERSAL, MANUAL_ADJUSTMENT |
| bill_status | ISSUED, VOID |
| bill_item_type | SESSION, MONTHLY, COURSE, WORKSHOP |
| payment_method | CASH, BANK_TRANSFER |
| conversation_kind | CLASS, DIRECT |
| attachment_status | UPLOADING, READY, ATTACHED, FAILED, DELETED |
| outbox_status | PENDING, PROCESSED, FAILED |

## Data dictionary

All primary keys are UUID. Timestamps are TIMESTAMPTZ. Money is BIGINT VND, never floating point. storage_path is a private Supabase Storage object path, never image bytes or a permanent signed URL.

### Identity and learner access

#### app_users

Application profile whose id equals auth.users.id.

| Column | Type | Rules |
| --- | --- | --- |
| id | UUID | PK, FK to auth.users.id |
| full_name | varchar(100) | required |
| role | user_role | required |
| avatar_path | text | nullable object path in the public `avatars` bucket |
| bio | text | nullable Tutor profile text |
| credential_summary | text | nullable Tutor profile text |
| time_zone | varchar(64) | required IANA zone; default Asia/Ho_Chi_Minh |
| created_at, updated_at | timestamptz | required |

bio and credential_summary are meaningful only for Tutor accounts. A separate TutorProfile table has no independent behavior yet.

#### students

Tutor-owned learner business profile; it can exist without an account.

| Column | Type | Rules |
| --- | --- | --- |
| id | UUID | PK |
| tutor_id | UUID | required FK to app_users; owner must be Tutor |
| full_name | varchar(100) | required |
| phone | varchar(30) | nullable |
| parent_name, parent_phone, parent_email | text/varchar | nullable contact information only |
| status | student_status | default ACTIVE |
| notes | text | nullable |
| created_at, updated_at | timestamptz | required |

#### student_access

Account access to one Tutor-owned Student profile.

| Column | Type | Rules |
| --- | --- | --- |
| id | UUID | PK |
| user_id | UUID | required FK to app_users |
| student_id | UUID | required FK to students |
| access_type | access_type | P0 writes SELF only |
| created_at | timestamptz | required |

Constraints: UNIQUE(user_id, student_id) and partial UNIQUE(student_id) where access_type is SELF. SELF requires a Student-role AppUser.

#### invitations

Secure invitation for account-to-Student-profile linking.

| Column | Type | Rules |
| --- | --- | --- |
| id | UUID | PK |
| student_id | UUID | required FK to students |
| recipient_email | varchar(254) | required |
| token_hash | varchar | required, unique; raw token is never stored |
| status | invitation_status | default PENDING |
| expires_at, accepted_at | timestamptz | expiry required; acceptance nullable |
| created_at | timestamptz | required |

Acceptance atomically creates or reuses StudentAccess. It never creates a Student by display-name matching.

### Classes, prices and enrollment

#### classes

The common learning unit.

| Column | Type | Rules |
| --- | --- | --- |
| id, tutor_id | UUID | PK; required Tutor FK |
| name | varchar(150) | required |
| subject, description | varchar/text | nullable |
| cover_image_path | text | nullable Storage path |
| class_type, tuition_policy | enums | required |
| capacity | integer | nullable for unlimited; otherwise positive |
| self_enrollment_enabled | boolean | default false |
| public_code | varchar(64) | nullable, unique, unguessable share code |
| planned_session_count | integer | positive and required only for COURSE |
| status | class_status | default DRAFT |
| published_at, completed_at, archived_at | timestamptz | nullable |
| created_at, updated_at | timestamptz | required |

There is no self_booking_enabled. Flexible Private is the only self-bookable type; open availability slots are the single booking control.

Class name, description and cover image may be edited without changing history. class_type and tuition_policy may change only before the Class has Enrollment or LessonSession history; after that, a Tutor creates a new Class rather than reinterpreting existing records.

#### pricing_terms

Versioned default Class price or Enrollment override. Class owns policy; a term supplies amount over a date range.

| Column | Type | Rules |
| --- | --- | --- |
| id, class_id | UUID | PK; required FK |
| enrollment_id | UUID | nullable FK; null means Class default |
| amount | bigint | required, >= 0 |
| effective_from, effective_to | date | start required; end nullable/inclusive |
| created_by_user_id | UUID | required FK to app_users |
| created_at | timestamptz | required |

Default terms for one Class cannot overlap. Override terms for one Enrollment cannot overlap. An override must belong to its Enrollment Class.

#### enrollments

Date-ranged Student membership in one Class.

| Column | Type | Rules |
| --- | --- | --- |
| id, class_id, student_id | UUID | PK and required FKs |
| starts_on, ends_on | date | start required; end nullable/inclusive |
| fixed_fee_snapshot | bigint | nullable; required at enrollment for Course/Workshop fixed fee |
| created_at, updated_at | timestamptz | required |

The same Student/Class has no overlapping ranges. Student and Class must share the same Tutor.

### Scheduling, attendance and prepaid sessions

#### recurring_schedules

Recurring generation rule, not lesson history.

| Column | Type | Rules |
| --- | --- | --- |
| id, class_id | UUID | PK and required FK |
| weekday | smallint | ISO 1 through 7 |
| start_time, end_time | time | required; end follows start |
| starts_on, ends_on | date | start required; end nullable |
| occurrence_count | integer | nullable, positive; schedule has an end date or occurrence count |
| is_active | boolean | default true |
| created_at, updated_at | timestamptz | required |

A recurring rule needs at least one stopping boundary: ends_on or occurrence_count. The generator stops at the earlier boundary if both are deliberately supplied. A Course generator additionally locks its Class and never creates more than planned_session_count LessonSessions.

#### tutor_availability_slots

Specific Tutor-level Flexible Private times.

| Column | Type | Rules |
| --- | --- | --- |
| id, tutor_id | UUID | PK and required Tutor FK |
| starts_at, ends_at | timestamptz | required; end follows start |
| is_open | boolean | default true |
| created_at | timestamptz | required |

#### lesson_sessions

Actual calendar lesson: generated, manual, booked, rescheduled, cancelled or make-up.

| Column | Type | Rules |
| --- | --- | --- |
| id, class_id, tutor_id | UUID | PK and required FKs; Tutor equals Class Tutor |
| recurring_schedule_id | UUID | nullable FK |
| recurring_occurrence_at | timestamptz | required with recurring source |
| availability_slot_id | UUID | nullable FK, unique |
| roster_mode | roster_mode | required |
| starts_at, ends_at | timestamptz | required; end follows start |
| status | lesson_status | default SCHEDULED |
| topic, cancellation_reason | text | nullable |
| created_at, updated_at | timestamptz | required |

Recurring sessions have schedule source. Flexible bookings have slot source. Manual/extra/make-up sessions have neither. A session cannot have both.

CLASS_ROSTER means future valid Enrollments are synchronized into the Session roster. SELECTED_PARTICIPANTS means only explicitly selected participants are present. Recurring sessions and ordinary Workshop sessions use CLASS_ROSTER; Flexible Private slot sessions and individual make-ups use SELECTED_PARTICIPANTS. A Tutor chooses the mode for a manual extra session.

#### lesson_participants

Participant, attendance, billability and frozen session price for one Enrollment in one Session.

| Column | Type | Rules |
| --- | --- | --- |
| id, lesson_session_id, enrollment_id | UUID | PK and required FKs |
| attendance_status | attendance_status | default PENDING |
| billability_override | boolean | nullable; null uses policy default, true/false is Tutor exception |
| unit_rate_snapshot | bigint | nullable for non-session fee policy; otherwise immutable and >= 0 |
| make_up_for_participant_id | UUID | nullable self FK |
| note | text | nullable tutor text, visible to the authorized SELF student only when note_updated_at is set and the enrollment is eligible |
| note_updated_at | timestamptz(6) | nullable server time of the last meaningful feedback change, no default or historical backfill |
| created_at, updated_at | timestamptz | required |

UNIQUE(lesson_session_id, enrollment_id) prevents duplicate roster entries. A Flexible Private slot session has exactly one participant.

Effective session billability is automatic unless a Tutor supplies billability_override:

- PER_SCHEDULED_SESSION: completed participant is billable, regardless of attendance.
- PER_ATTENDED_SESSION: completed Present participant is billable.
- PER_SESSION: completed Present or No-show participant is billable; Absent (excused) is not billable. The tutor decides per absence using attendance statuses: Absent = excused, No-show = billable.
- HOURLY and PER_BOOKED_SESSION: completed participant is billable, including an absence/no-show when the lesson was delivered.
- CANCELLED, PENDING, and prepaid-covered participants are not billable by default.
- Monthly, Course, and Workshop policies do not derive a BillItem from a participant.

#### prepaid_session_ledger

Append-only session usage ledger; it is not package purchasing.

| Column | Type | Rules |
| --- | --- | --- |
| id, enrollment_id | UUID | PK and required FK |
| lesson_participant_id | UUID | nullable FK |
| delta_sessions | integer | required, non-zero |
| reason | prepaid_ledger_reason | required |
| description | text | required for MANUAL_ADJUSTMENT |
| reversal_of_id | UUID | nullable self FK |
| created_by_user_id | UUID | required FK |
| created_at | timestamptz | required |

Current balance is SUM(delta_sessions). A completed Present participant creates one active LESSON_CONSUMPTION of -1. An included make-up, identified by make_up_for_participant_id with billability_override set false, creates no extra consumption. Correction writes REVERSAL, never deletes history. Balance cannot become negative. Consumption is rejected when that LessonParticipant already has an active SESSION BillItem; Tutor must void or correct the Bill first.

### Billing and payment

#### bills

One issued tuition record for an Enrollment.

| Column | Type | Rules |
| --- | --- | --- |
| id, enrollment_id | UUID | PK and required FK |
| status | bill_status | default ISSUED |
| period_starts_on, period_ends_on | date | required, inclusive; start cannot follow end |
| total_amount | bigint | required, > 0; transactionally maintained |
| issued_at | timestamptz | required |
| note | text | nullable |
| voided_at, void_reason | timestamptz/text | nullable |
| created_at, updated_at | timestamptz | required |

No Payment means unpaid. One Payment means paid. Paid Bills cannot change or be voided in P0. The stored total_amount must equal the sum of non-voided BillItem amounts plus BillAdjustment amount_delta values; a trigger or locked transaction maintains this invariant.

#### bill_items

Immutable source charge. Monthly, Course and Workshop items do not require LessonParticipant.

| Column | Type | Rules |
| --- | --- | --- |
| id, bill_id, enrollment_id | UUID | PK and required FKs; enrollment equals Bill enrollment |
| item_type | bill_item_type | required |
| lesson_participant_id | UUID | nullable FK; required for SESSION |
| billing_month | date | nullable; required first day of month for MONTHLY |
| description | text | required |
| quantity | numeric | required, positive |
| unit_amount, amount | bigint | required, immutable, >= 0 |
| voided_at, created_at | timestamptz | nullable/required |

SESSION has participant only. MONTHLY has billing month only. COURSE and WORKSHOP have neither.

#### bill_adjustments

Auditable signed correction to an unpaid Bill.

| Column | Type | Rules |
| --- | --- | --- |
| id, bill_id | UUID | PK and required FK |
| amount_delta | bigint | required, non-zero |
| description | text | required, non-blank |
| created_by_user_id | UUID | required Tutor-owner FK |
| created_at | timestamptz | required |

#### payments

One immutable full manual payment.

| Column | Type | Rules |
| --- | --- | --- |
| id, bill_id | UUID | PK; Bill FK is unique |
| amount | bigint | required and equals Bill total |
| paid_at | timestamptz | required |
| method | payment_method | required |
| note, created_at | text/timestamptz | nullable/required |

### P1 messaging

#### conversations

One Class thread or one direct Tutor-Student thread.

| Column | Type | Rules |
| --- | --- | --- |
| id | UUID | PK |
| kind | conversation_kind | required |
| class_id | UUID | nullable FK; required for CLASS |
| direct_key | varchar(100) | nullable unique canonical sorted account-pair key; required for DIRECT |
| created_at | timestamptz | required |

CLASS requires class_id and one Class can have at most one CLASS conversation. DIRECT requires direct_key and exactly two current members.

#### conversation_members

Membership and read state.

| Column | Type | Rules |
| --- | --- | --- |
| conversation_id, user_id | UUID | required FKs; composite PK |
| joined_at | timestamptz | required |
| left_at, last_read_at | timestamptz | nullable |

#### messages

Published messages. The current use cases do not require persistent AI text drafts.

| Column | Type | Rules |
| --- | --- | --- |
| id, conversation_id, sender_user_id | UUID | PK and required FKs |
| client_request_id | UUID | required idempotency key |
| body | text | nullable; body or attachment required |
| sent_at, created_at | timestamptz | required |

UNIQUE(sender_user_id, client_request_id) makes a Send retry return existing Message.

#### message_attachments

Private image upload metadata. It is required because UC21 uploads before Send.

| Column | Type | Rules |
| --- | --- | --- |
| id, conversation_id, uploaded_by_user_id | UUID | PK and required FKs |
| message_id | UUID | nullable FK |
| storage_path | text | required, unique |
| original_name, content_type | text | required |
| size_bytes | bigint | required, positive |
| status | attachment_status | default UPLOADING |
| failure_reason | text | nullable; shown only to uploader |
| created_at, attached_at, deleted_at | timestamptz | created required; others nullable |

Only uploader sees UPLOADING, READY or FAILED attachment state. A retry changes FAILED to UPLOADING and then READY. Send verifies owner, conversation and READY state, then attaches it to exactly one Message. ATTACHED assets are visible only through authorized conversation access.

The private `chat-images` bucket accepts JPEG, PNG, and WebP, up to 5 MiB per image. The chat upload flow must also validate the image content.

### P2 notifications

#### notification_outbox

Reliable internal event record. Source action and outbox event commit together.

| Column | Type | Rules |
| --- | --- | --- |
| id | UUID | PK |
| event_type | varchar(80) | required |
| dedupe_key | varchar(200) | required, unique |
| payload | jsonb | required safe event data |
| status | outbox_status | default PENDING |
| attempt_count | integer | default 0, >= 0 |
| available_at, processed_at | timestamptz | required/nullable |
| last_error | text | nullable |
| created_at | timestamptz | required |

#### notifications

Per-recipient in-app record created by outbox worker.

| Column | Type | Rules |
| --- | --- | --- |
| id, outbox_id, recipient_user_id | UUID | PK and required FKs |
| title, body | text | required |
| resource_path | text | nullable; auth is checked again when opened |
| read_at, created_at | timestamptz | nullable/required |

UNIQUE(outbox_id, recipient_user_id) prevents duplicate retry output.

## Class type and tuition policy matrix

| Class type | Session source | Capacity | Allowed policy |
| --- | --- | --- | --- |
| Fixed Group | recurring/manual | null or positive | fixed monthly, per scheduled, per attended |
| Fixed Private | recurring/manual | exactly 1 | fixed monthly, per scheduled, per session, hourly |
| Flexible Private | slot booking; manual make-up allowed | no Class limit; one per slot | per booked, per session, hourly |
| Course | recurring/manual; planned count required | null or positive | fixed course fee, per scheduled |
| Workshop | one manual session | null or positive | one-time workshop fee |

DRAFT is Tutor-only. PUBLISHED is exposed through a safe public projection and accepts self-enrollment only when enabled. COMPLETED and ARCHIVED reject enrollment. A Workshop completes after its session resolves; a Course completes after its planned set resolves.

Prepaid session balance is available to FIXED_PRIVATE and FLEXIBLE_PRIVATE Enrollments. It may cover a completed Present lesson for PER_SCHEDULED_SESSION, PER_SESSION, PER_BOOKED_SESSION, or HOURLY pricing. It is not enabled for monthly, Course, or Workshop policies. A successful prepaid consumption suppresses the corresponding session BillItem; zero balance follows the team-approved fallback rule.

## Tuition calculation and duplicate prevention

### Price timing

- Session policies select active Enrollment override, otherwise active Class default, by session local date. Amount freezes in unit_rate_snapshot when the LessonParticipant is created. A later rate term affects newly generated sessions only, unless Tutor explicitly reprices future unbilled participants.
- Monthly selects active term on approved monthly anchor date and creates one MONTHLY item.
- Course/Workshop select term at enrollment and freeze in fixed_fee_snapshot.
- Hourly uses completed duration and frozen rate. Team must define VND rounding.
- A rate change creates a new PricingTerm; it never changes existing participant, BillItem or fixed-fee snapshots.

### Eligibility

- Per scheduled: completed, policy-billable participants, including absence by default.
- Per attended: completed Present participants by default.
- Per session: completed Present and No-show participants; Absent (excused) is excluded.
- Per booked and hourly: completed participants by default, including delivered absence/no-show.
- Monthly/Course/Workshop are independent of attendance.

### Duplicate rules

- One active SESSION BillItem per LessonParticipant.
- One active MONTHLY BillItem per Enrollment and calendar month.
- One active COURSE BillItem per Course Enrollment.
- One active WORKSHOP BillItem per Workshop Enrollment.
- Voiding a Bill voids items together, allowing a corrected Bill.
- An active prepaid LESSON_CONSUMPTION covers its participant and excludes it from session BillItem creation.

Bill period is required even when a Bill contains only one Course or Workshop line. It supports the tuition history screen, month/range search, and review before payment.

If attendance correction changes an unpaid billed participant's monetary eligibility, the original BillItem remains immutable. The Tutor either adds an explained BillAdjustment or voids and regenerates the unpaid Bill. A paid Bill cannot be financially corrected in P0 because refunds/credit notes are deferred.

## Roster synchronization

Roster synchronization applies only to sessions whose roster_mode is CLASS_ROSTER: recurring and ordinary manual sessions in Fixed Group, Fixed Private, Course and Workshop Classes. It does not auto-add participants to Flexible Private slot sessions, individual make-ups, or another SELECTED_PARTICIPANTS session.

- New Enrollment: add PENDING participants only to eligible future Class-organized sessions on/after starts_on.
- A new Workshop Enrollment before the Workshop event is synchronized into its future CLASS_ROSTER session; enrollment after the event is rejected.
- Enrollment end: remove only future PENDING, unbilled, non-make-up participants after ends_on.
- Never rewrite a participant with saved attendance, a billability exception, active BillItem, prepaid consumption, or make-up relationship.
- Backdating an enrollment may add a participant only to a historical session with no finalized attendance, prepaid or billing data.

## Constraints and transactions

### Database constraints

- Checks: money, positive capacity, non-zero ledger delta, valid ranges and ISO weekday.
- Exclusion constraints: non-overlapping Enrollment ranges per Student/Class; non-overlapping default PricingTerms per Class and overrides per Enrollment.
- Unique: availability_slot_id and recurring schedule/occurrence in LessonSession; lesson_session_id/enrollment_id in LessonParticipant; bill_id in Payment; sender/client_request_id in Message.
- Partial unique: one CLASS Conversation per class_id; one current SELF access per Student; active BillItem source claims.
- btree_gist exclusion: non-cancelled Tutor lesson time ranges cannot overlap; adjacent ranges may touch.
- Partial unique indexes implement active BillItem source claims.

### Cross-entity integrity

Transactions and PostgreSQL triggers where necessary enforce:

- Tutor-only ownership of Class, Student, schedule, availability and financial writes.
- Student/Class same Tutor in Enrollment.
- Session Tutor equals Class Tutor; Participant Enrollment belongs to Session Class.
- RecurringSchedule and its sourced LessonSession have the same Class.
- Slot Tutor equals Session Tutor.
- A recurring-sourced session uses CLASS_ROSTER; an availability-sourced Flexible Private session uses SELECTED_PARTICIPANTS.
- A Workshop has one CLASS_ROSTER session.
- Flexible slot session has exactly one participant.
- BillItem Enrollment equals Bill Enrollment and participant belongs to that enrollment.
- Prepaid consumption belongs to participant enrollment and only follows completed Present attendance.
- Sender is active ConversationMember; attachment belongs to sender/conversation before publish.
- A MessageAttachment message_id, when present, belongs to its attachment conversation_id.
- A CLASS Conversation belongs to one Class; a DIRECT Conversation has exactly two authorized members.
- An active Student account joins its Class conversation only while it has an active Enrollment and StudentAccess for that Class Tutor. Ending the last active Enrollment marks its ConversationMember left.

### Required transactions

| Operation | Atomic behavior |
| --- | --- |
| Self-enroll | Take an advisory lock keyed by Tutor ID plus authenticated AppUser ID, then lock Class; validate published/enabled/capacity; find StudentAccess for target Tutor or create Student plus access; prevent duplicate Enrollment; create roster and active Class-conversation membership; create outbox event. |
| Accept invitation | Lock invitation and take the same advisory lock keyed by its Tutor ID plus authenticated AppUser ID; validate email/status/expiry; create/reuse StudentAccess; add membership for active Class conversations; mark accepted. |
| Generate recurrence | Lock schedule and, for Course, its Class; respect date/count boundary and planned_session_count; use occurrence uniqueness; create session and eligible roster. |
| Flexible booking | Lock Slot, Tutor calendar and Student account calendar; validate access/enrollment/type; create Session plus one Participant. |
| Attendance correction | Lock Enrollment and Participant; update attendance; create/reverse exactly one prepaid consumption when eligible; reject negative balance. |
| Generate Bill | Lock Enrollment, eligible sources and prepaid ledger state; exclude active prepaid consumption; create BillItems/adjustments; compute total; rely on unique source claims. |
| Bill adjustment | Lock unpaid Bill; require description; insert adjustment and update total together. |
| Payment | Lock Bill; reject void/paid; require exact current total; insert unique Payment. |
| End enrollment | Lock Enrollment; preserve historical records; remove provisional CLASS_ROSTER participants after end date; cancel future Flexible Private sessions whose sole participant belongs to that Enrollment; mark Class conversation membership left; enqueue affected notifications. |
| Archive Class | Lock Class; mark archived; close availability slots and cancel future sessions/bookings; retain history and enqueue affected notifications. |
| Send message/image | Reuse sender request id; validate membership/attachment ownership; publish Message and attach draft asset. |
| Notification | Source action and Outbox commit together. A worker retries recipient Notification writes; failure never rolls source action back. |

## Authorization, RLS and Supabase Auth

- Browser users authenticate through Supabase Auth. Express verifies session and applies business authorization. Prisma/server credentials never reach browser.
- Tutor queries scope by owned tutor_id. Student queries require StudentAccess plus authorized Enrollment/session/bill.
- Self-enrollment reuses a Student profile only through current account StudentAccess within the target Tutor; display name is never a match key.
- Enable RLS on business tables as defense in depth. Private Storage verifies uploader/recipient/conversation access before issuing URLs.

UC01-UC04 must say:

| Use case | Supabase behavior |
| --- | --- |
| Register | Supabase Auth creates credentials; app creates AppUser tied to auth.users.id. |
| Sign in | Supabase session and AppUser role route to Tutor dashboard or Student portal. |
| Change password | Supabase authenticated password-update flow. |
| Reset password | Supabase recovery email/session. |

## Lifecycle and deferred work

Students archive; Classes complete/archive; Enrollments end by date; schedules deactivate; slots close; sessions cancel; invitations revoke/expire; unpaid Bills void. Payments, BillItems, adjustments and ledger rows are immutable.

Deferred: parent/guardian portal, shared Tutor organization, Flexible Group/waitlists, refunds/credit notes, structured achievement cards, materials, assignments, submissions and persistent AI draft history.

## Review checklist before Prisma migration

- [ ] Team confirms invitation scope, zero-prepaid behavior, monthly anchor, hourly rounding, future-session repricing and post-enrollment chat access.
- [ ] Team approves Class type/policy/capacity matrix.
- [ ] UC01-UC04 are revised to use Supabase Auth, not application-managed passwords.
- [ ] Team decides whether P1/P2 tables are baseline or feature migrations.
- [ ] Only then write Prisma schema, generate create-only migration, review SQL and apply to a clean development database.
