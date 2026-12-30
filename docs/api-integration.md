# API Integration

This document defines API integration flows for application modules.

Business requests use `VITE_SERVER_ORIGIN` and `Authorization: Bearer <Supabase access token>`. [apiRequest](../frontend/src/services/api.ts) handles JSON responses, empty `204` responses, and HTTP errors through `ApiError` (`status`, `message`, optional `code` and `fields`).

## Authentication and profile

Integration: [Supabase client](../frontend/src/lib/supabase.ts), [Auth provider](../frontend/src/auth/auth-provider.tsx), [Onboarding](../frontend/src/pages/auth/onboarding.tsx).

| Function | API / SDK call | Result |
| --- | --- | --- |
| Register / sign in | Supabase `auth.signUp`, `auth.signInWithPassword`, `auth.signInWithOAuth` | Creates or restores a session |
| Restore application profile | `GET /api/me` | Returns `{ profile: { id, fullName, role } }` |
| Complete onboarding | Supabase `auth.updateUser`, then `POST /api/me/profile` | Saves onboarding metadata and initializes the application profile |
| Resend verification / request password reset | Supabase `auth.resend`, `auth.resetPasswordForEmail` | Requests the corresponding authentication email |
| Sign out | Supabase `auth.signOut` | Clears the session and application profile |

Session changes trigger profile loading. Incomplete onboarding returns `422` and requires profile completion. Registration and session management use Supabase directly; there are no Express `/auth/*` proxy endpoints.

## Tutor classes

Integration: [Classes page](../frontend/src/pages/tutor/classes.tsx) → [class-service.ts](../frontend/src/services/class-service.ts).

Access: `TUTOR`; backend scopes records to the signed-in tutor.

| Service function | Endpoint | Request / response |
| --- | --- | --- |
| `fetchClasses` | `GET /api/classes?status=` | Optional status; returns `{ items: ClassItem[] }` |
| `fetchClass` | `GET /api/classes/:id` | Returns `ClassItem` |
| `createClass` | `POST /api/classes` | Class details and tuition settings; returns `201` with `ClassItem` in `DRAFT` status |
| `updateClass` | `PATCH /api/classes/:id` | Editable details or status; returns updated `ClassItem` |
| `archiveClass` | `POST /api/classes/:id/archive` | Returns archived `ClassItem` |

Creation requires `name`, `classType`, `tuitionPolicy`, and `tuitionAmount`; course classes also require `totalSessions`. Optional fields include subject, description, capacity, cover image path, and self-enrollment settings.

After create, edit, publish, unpublish, or archive succeeds, the page reloads the class list. Save errors appear at form level. Search and filters run on the loaded list.

### Class cover images

Integration: Classes page → [storage-service.ts](../frontend/src/services/storage-service.ts) → Supabase Storage.

`uploadFile("class-covers", file)` uploads the image and returns `{ path, publicUrl }`. The class request saves the storage `path` as `coverImagePath`. The UI resolves the display URL through `getPublicUrl`. Accepted formats are JPEG, PNG, and WebP, up to 2 MB. Storage uploads and class saves are separate operations.

## Tutor student profiles

Integration: [Students page](../frontend/src/pages/tutor/students.tsx) / [Student form](../frontend/src/features/students/student-form-dialog.tsx) → [student-service.ts](../frontend/src/features/students/student-service.ts).

Access: `TUTOR`; records belong to the signed-in tutor.

| Service function | Endpoint | Request / response |
| --- | --- | --- |
| `listStudents` | `GET /api/students` | Returns `{ items: Student[] }` |
| `createStudent` | `POST /api/students` | `StudentInput`; returns created `Student` |
| `updateStudent` | `PATCH /api/students/:id` | `StudentInput`; returns updated `Student` |
| `setStudentStatus` | `PATCH /api/students/:id` | `{ status: "ACTIVE" \| "ARCHIVED" }`; returns updated `Student` |
| `deleteStudent` | `DELETE /api/students/:id` | Returns `204`; referenced records return `409 RECORD_IN_USE` |

`StudentInput` contains `fullName`, `phone`, `email`, `parentName`, `parentPhone`, `parentEmail`, and `notes`. At least one of `phone` or `parentPhone` is required.

After a successful write, the page adds, replaces, or removes the record in local state and displays success feedback. The form maps server validation errors to individual fields. Search, filtering, sorting, and pagination run on the loaded list.

## Tutor-managed enrollments

Integration: [Enrollments dialog](../frontend/src/features/students/enrollments-dialog.tsx) → [enrollment-service.ts](../frontend/src/features/students/enrollment-service.ts).

Access: `TUTOR`.

| Service function | Endpoint | Request / response |
| --- | --- | --- |
| `listClassOptions` | `GET /api/class-options` | Returns `{ items: ClassOption[] }` for published class options |
| `listEnrollments` | `GET /api/students/:id/enrollments` | Returns `{ items: Enrollment[] }` |
| `createEnrollment` | `POST /api/students/:id/enrollments` | `{ classId, startsOn, endsOn }`; returns created enrollment |
| `updateEnrollment` | `PATCH /api/enrollments/:id` | `{ startsOn, endsOn }`; returns updated enrollment |

Dates use `YYYY-MM-DD`; both start and end dates are inclusive, and `endsOn` can be `null`. The dialog loads classes and enrollments together, then updates its list after successful writes.

The backend checks publication, archived students, capacity, overlapping enrollments, and required pricing. Business conflicts return codes such as `CLASS_FULL`, `ENROLLMENT_OVERLAP`, and `NO_PRICING`.

## Account-linking invitations

Integration: [Invitation service](../frontend/src/features/students/invitation-service.ts), [Tutor invite dialog](../frontend/src/features/students/invite-dialog.tsx), [Accept invitation page](../frontend/src/pages/invite/accept-invitation.tsx).

| Access | Service function | Endpoint | Request / response |
| --- | --- | --- | --- |
| Tutor | `getInviteStatus` | `GET /api/students/:id/invitation` | Returns `{ linked, state, invitation }` |
| Tutor | `createInvitation` | `POST /api/students/:id/invitations` | `{ recipientEmail }`; returns token, recipient, expiry, and class names |
| Student | `openInvitation` | `GET /api/invitations/:token` | Returns invitation state and details |
| Student | `acceptInvitation` | `POST /api/invitations/:token/accept` | Links the account and returns the resulting state |
| Student | `requestCorrection` | `POST /api/invitations/:token/correction` | `{ note }`; UI changes to `correction-requested` |

The tutor creates a link for an active student with an enrollment that has not ended. The link covers the profile's eligible enrollments, expires after seven days, and replaces previous open links.

Students sign in, review the invitation, and explicitly accept or request a correction. Signing in alone does not accept it. The account email must match the recipient. Expired, revoked, already-linked, and mismatched invitations produce corresponding UI states or errors.

## Student classes and self-enrollment

Integration: [Student classes page](../frontend/src/pages/student/classes.tsx) → [student-portal-service.ts](../frontend/src/features/student-portal/student-portal-service.ts) → [student-class-api.ts](../frontend/src/features/student-portal/student-class-api.ts).

Access: `STUDENT`.

| API function | Endpoint | Request / response |
| --- | --- | --- |
| `fetchStudentClasses` | `GET /api/student/classes` | Returns `{ items: StudentClassItem[] }` |
| `fetchClassByCode` | `GET /api/student/classes/by-code?code=...` | Returns class details; service converts `404` to `null` |
| `postEnrollment` | `POST /api/student/classes/:id/enroll` | Returns `201` with the updated class |

The page separates enrolled classes from available classes. Public-code lookup opens class details before enrollment. After enrollment succeeds, the page replaces the class in local state and switches to the enrolled tab.

The backend checks publication, self-enrollment settings, capacity, and existing enrollment. Errors include `SELF_ENROLLMENT_CLOSED`, `CLASS_FULL`, and `ALREADY_ENROLLED`.

## Tutor calendar and scheduling

Integration: [Calendar page](../frontend/src/pages/tutor/calendar.tsx) → [scheduling-service.ts](../frontend/src/services/scheduling-service.ts).

Access: `TUTOR`. All endpoints below use the prefix `/api/scheduling`.

| Service function | Method / path | Request / response |
| --- | --- | --- |
| `fetchCalendar` | `GET /lessons?from=...&to=...` | Returns `{ items: SavedLesson[], availability: Availability[] }` |
| `fetchLessonHistory` | `GET /lessons/:id/history` | Returns history items, mapped to display text |
| `previewCalendarSchedule` | `POST /classes/:id/preview` | Schedule details; checks returned conflicts |
| `saveCalendarLesson` — create | `POST /classes/:id/lessons` | Schedule details and `requestId` |
| `saveCalendarLesson` — reschedule | `POST /lessons/:id/reschedule` | `{ startsAt, endsAt, scope, reason, requestId }` |
| `saveCalendarLesson` — make-up | `POST /lessons/:id/make-up` | Time range, participant ID, fee settings, and `requestId` |
| `cancelCalendarLesson` | `POST /lessons/:id/cancel` | `{ scope, reason, requestId }` |

Schedule details contain `date`, `start`, and `end`. Recurring schedules also send `weekdays` and an ending condition (`until` or `count`). Reschedule and make-up timestamps include `+07:00`.

The page loads classes and saved calendar data. `toCalendarLesson()` maps server timestamps, attendance, series, and make-up references to the UI model. Writes trigger a calendar reload. Failed saves preserve the draft, and retries retain the same request ID. Preview checks conflicts before confirmation; backend writes also enforce scheduling rules.

## Student schedule, attendance and tuition

Integration: [Class page](../frontend/src/pages/student/class-detail.tsx), [Schedule page](../frontend/src/pages/student/schedule.tsx), [My Tuition page](../frontend/src/pages/student/balance.tsx) and [link prompt](../frontend/src/features/student-portal/link-prompt.tsx) → [student-portal-service.ts](../frontend/src/features/student-portal/student-portal-service.ts) → [student-portal-api.ts](../frontend/src/features/student-portal/student-portal-api.ts).

Access: `STUDENT`, read-only. The account ID comes from the verified session. Every query is limited to enrollments of student profiles linked to that account.

| Service function | Endpoint | Request / response |
| --- | --- | --- |
| `getLinkStatus` | `GET /api/student/link-status` | Returns `{ linked, enrollmentCount }` |
| `listStudentSessions` | `GET /api/student/lessons?classId=&from=&to=` | All filters optional; returns `{ items: StudentLessonDto[] }`, oldest first |
| `getStudentBills` | `GET /api/student/bills?classId=` | Optional class; returns `{ items: StudentBillDto[], summary: { total, paid, remaining }, prepaid: [{ classId, className, sessionsLeft }] }`, newest period first |

**Lessons.** `date`, `start` and `end` are Vietnam time (`YYYY-MM-DD`, `HH:mm`). `from` is inclusive and `to` is exclusive; when both are sent, the range can be at most 400 days. Each item has `lessonStatus` (`SCHEDULED`, `COMPLETED`, `CANCELLED`), `attendance` (`PENDING`, `PRESENT`, `ABSENT`, `NO_SHOW`), `makeUpFor` (date of the missed lesson), `cancellationReason` and `tutorNote`. The Schedule and class pages load all lessons. The Classes page sends today as `from` to show the next lesson on each card. Lessons outside the enrollment dates (both inclusive) are left out unless the tutor already recorded attendance, a note or a charge, or the lesson is a make-up. The pages show `NO_SHOW` as "No-show", separate from "Absent".

**Bills.** Amounts are whole VND as JSON numbers, unlike `/api/billing`, which returns strings. Only issued bills are returned; void bills are left out. `total` already includes the adjustments. A payment covers the full bill, so `status` is `PAID` or `UNPAID`. Bill lines are ordered by lesson date. `quantity` can be a fraction for hourly tuition, and the page shows at most two decimals.

Errors: `400 VALIDATION_ERROR` for an invalid class ID, date or range; `404 NOT_FOUND` for a class the student is not enrolled in, whether or not it exists.

The class page loads the student's classes first, then the lessons and bills of the selected class. The link prompt checks again on every page change and stays hidden if the check fails.

## Student private-slot booking

Not implemented yet. The booking button stays hidden while `BOOKING_AVAILABLE` is `false` in [student-portal-service.ts](../frontend/src/features/student-portal/student-portal-service.ts); the functions below still use mock data.

| Service function | Endpoint | Request / response |
| --- | --- | --- |
| `listBookableSlots` | `GET /api/student/availability?from=...&to=...` | Date range; returns slot days with available time ranges and class context |
| `bookPrivateSlot` | `POST /api/student/bookings` | `{ slotId, classId, requestId }`; returns the saved booking/session state |

Access: `STUDENT`. The backend must validate enrollment, class type, slot availability, and tutor conflicts. Booking must reserve the slot and create the corresponding persisted record atomically.

Load available slots for the visible date range. Submit the selected slot with its class and request ID. After a successful response, reload sessions and slots, navigate to the booked date, and display the status returned by the server. Preserve the selection and display the error if booking fails.

## Tutor attendance and feedback

Screen: [Attendance](../frontend/src/pages/tutor/attendance.tsx).

| Action | Endpoint | Request / response |
| --- | --- | --- |
| Load attendance roster | `GET /api/lessons/:id/attendance` | Lesson details and participant attendance/notes |
| Save attendance and feedback | `PUT /api/lessons/:id/attendance` | `{ participants: [{ participantId, status, note }] }`; returns saved attendance |

Access: owning `TUTOR`. The backend must validate participant ownership, lesson state, allowed attendance values, and make-up constraints. Attendance and lesson completion must be saved consistently. Reload the saved roster after a successful response. Preserve unsaved changes and display validation or request errors on failure.

## Tutor tuition and payments

Screen: [Tuition & Payments](../frontend/src/pages/tutor/tuition.tsx).

| Action | Endpoint | Integration behavior |
| --- | --- | --- |
| Load monthly fees | `GET /api/students/:id/fees?month=YYYY-MM` | Display charge breakdown and payment totals |
| List payments | `GET /api/payments?month=YYYY-MM&studentId=...` | Display payment records for the selected period/student |
| Record payment | `POST /api/payments` | Submit payment details, then refresh payment records and fee totals |
| Edit payment note | `PATCH /api/payments/:id` | Submit note changes and update the displayed record |
| Void payment | `POST /api/payments/:id/void` | Submit a reason, retain history, and refresh totals |

Access: owning `TUTOR`. Amounts and totals must come from backend calculations using pricing, attendance, and saved financial records. Failed writes must preserve the form; successful writes must refresh affected totals.

## Tutor dashboard

Screen: [Dashboard](../frontend/src/pages/tutor/dashboard.tsx).

**Endpoint:** `GET /api/dashboard?date=YYYY-MM-DD`, restricted to `TUTOR`. Returns today's lessons, pending fees, recent activity, and urgent items for the signed-in tutor.

Load summaries for the selected date. Refresh them after related attendance, scheduling, or payment changes. Reuse the corresponding backend calculations for totals. Display loading, empty, and error states without substituting sample figures.

## Messaging

Screen: [Messages](../frontend/src/pages/tutor/messages.tsx).

| Action | Endpoint | Request / response |
| --- | --- | --- |
| List conversations | `GET /api/conversations` | Returns the caller's conversations |
| Read message history | `GET /api/conversations/:id/messages?cursor=...&limit=...` | Returns messages and the next-page cursor |
| Send a message | `POST /api/conversations/:id/messages` | `{ body, requestId }`; returns the persisted message |

Check conversation membership for reads and writes. Load history when a conversation is selected and use the cursor to fetch older messages. Submit messages with a request ID, append the saved message after confirmation, and preserve the draft if sending fails. Reuse the same request ID when retrying a send and deduplicate confirmed messages by ID.
