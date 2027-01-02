# Frontend server-state migration

## Audit and implementation plan

The audit covered frontend API services, fetching effects, custom stores/hooks, SDK authentication, browser broadcasts, Socket.IO subscriptions, polling, and existing integration tests before changing consumers.

| Area | Original ownership / duplication | Migration |
| --- | --- | --- |
| Authentication / MFA | AuthProvider and MfaGate separately requested `/api/me`; profile, error, loading and retry state were copied into React state | Share the account's `me` query; retain Supabase's session subscription and recovery handling |
| Classes | Layout-owned external store plus page fetching effects; separate upcoming-lesson effects | Shared class list query, intent prefetching, query-backed detail/members/upcoming lessons, response updates that preserve list-only seat counts |
| Students / enrollments / invitations | Lists, directories, enrollment options and invitation status loaded into component state | Account-scoped queries; writes invalidate their related resources; imperative validation reads go through QueryClient |
| Calendar / attendance | Fetching effects, class-list promises, reload counters, lesson-history copies | Range/identity keys, shared reference reads, dependent queries, separate history query, mutation invalidation |
| Tuition / prepaid | Custom `useBillingQuery` effect, refresh counters, balance overlays | Explicit billing resource keys, useQuery-backed helper, mutations, direct ledger/overview cache updates |
| Student portal | Classes, sessions and bills fetched independently in several pages; link status fetched on every route | Shared hooks and keys by class/date; link status invalidated by enrollment/invitation changes |
| Dashboard | Per-section effect state; both charts loaded projections of the same trends endpoint | Section queries and one shared cached trends result |
| Messaging | Screen/thread/unread polling loops, separate media/signed-URL cache, repeated class-card conversation reads | Query-backed reads, one shared wildcard subscription per service/client, incremental thread catch-up, query-backed media/URLs |
| Search / notifications / public profiles / health | Effects, debounce timers, notification polling and pagination state | Debounced query keys, query polling, notification head query plus explicit older-page infinite query, public-profile and health queries |

Implementation order followed the plan: infrastructure/authentication; classes/students/enrollments; scheduling/attendance; tuition/student portal; messaging; remaining UI integrations; regression verification. API paths, HTTP payloads, revision checks, pricing/attendance rules, financial conflict handling and message request IDs remain in their existing services and business logic. Backend and database configuration were not changed; Zustand was not added.

## Architecture

- `src/lib/query-client.ts` creates the central QueryClient and defines key prefixes, cache lifetimes and account-cache epochs.
- `src/hooks/use-server-query.ts` provides account-scoped useQuery reads, useMutation actions with resource-specific invalidation, and QueryClient reads for user-triggered validation/lookups.
- Private keys use `["account", authUserId, resource, ...identityAndFilters]`. Tokens are not used as authentication query keys. Messaging includes an opaque service identity after its resource to isolate injected/replaced services too.
- Billing keys explicitly include the operation (`options`, `bills`, `bill`, `payments`, enrollment purpose, `prepaid`, `prepaid-overview`) and filter/identity. Loader names, function identity and refresh counters are not keys.
- Server records and request status belong to QueryClient. Filters, selection, form input, unsaved attendance/feedback, optimistic pending messages, AI drafts, focus, toasts and temporary interaction state stay in React.
- Mutations retain contextual validation/errors and execute the original service operations. `useServerAction` is a typed callable adapter around useMutation so existing multi-step handlers can retain their sequencing and error behavior. No write is automatically retried.
- Successful response patches cancel older reads for the same key. Class-list updates preserve enrollment counts absent from single-class responses and never seed a partial list. Explicit attendance reload discards the local draft even when structural sharing preserves the fetched object.
- Existing HTTP/conversation transport deduplication remains for concurrent service callers. QueryClient adds freshness across completed requests, navigation and multiple observers.

The policies intentionally override TanStack's [default freshness, retry and focus behavior](https://tanstack.com/query/latest/docs/framework/react/guides/important-defaults). Invalidation uses [resource prefixes](https://tanstack.com/query/latest/docs/framework/react/guides/query-invalidation), scoped to the current account rather than invalidating the whole cache.

## Request and retention policies

| Data | staleTime | gcTime | Automatic updates |
| --- | --- | --- | --- |
| Class/reference options, own/public tutor profile | 5 minutes | 10 minutes | Stale mount/reconnect; explicit invalidation |
| General lists, invitation eligibility, lesson notes/feedback, student link status | 30–60 seconds | 10 minutes | Stale mount/reconnect; explicit invalidation |
| Calendar, attendance lists, billing, student sessions/balances | 30 seconds | 10 minutes | Stale mount/reconnect; targeted mutation invalidation |
| Dashboard trends | 5 minutes | 10 minutes | Related financial/attendance mutations invalidate dashboard |
| Dashboard stats/lessons/unpaid bills | 60 seconds | 10 minutes | Related mutations invalidate dashboard |
| Booking availability | 15 seconds | 10 minutes | Booking success or conflict invalidates availability/sessions |
| Chat conversations/messages/unread | 15 seconds | 10 minutes | Socket events/reconnect; 60-second reconciliation with a subscription; existing faster fallback for services without subscriptions |
| Chat search / global search | 30 seconds | 60 seconds | Debounced input; related writes/events invalidate search |
| Chat media | 60 seconds | 10 minutes | Conversation version and socket invalidation |
| Signed image URLs | 240 seconds | 240 seconds | New stale observer or explicit image retry, before the server's 300-second expiry |
| Notifications | 30 seconds (head), 60 seconds (older pages) | 10 minutes | Head only polls every 45 seconds; stale focus/reconnect; older pages load only on demand |
| Invitation-token review / MFA factors | Immediately stale | 0 | Explicit identity/security actions; no durable token/setup cache |
| Backend health | 30 seconds | 60 seconds | Stale mount/reconnect |

All reads and writes have automatic retries disabled. Focus refetch is disabled by default; notifications explicitly enable it. Intervals stop in hidden tabs and queries pause when offline through TanStack's focus/online managers. Nothing is persisted to browser storage. The existing prepaid overview's request batches remain limited to six; its server API was not redesigned.

## Invalidation and real-time synchronization

| Write / event | Cache action |
| --- | --- |
| Class create/edit/status/code | Patch the cached list where a complete list exists; invalidate relevant detail/members, schedule, attendance, options, dashboard/search resources |
| Student create/edit/archive/delete | Patch list responses; invalidate classes/members, enrollments, invitation status, calendar/attendance, dashboard, search and billing options |
| Enrollment changes | Patch enrollment rows; invalidate students, classes/members, scheduling, attendance, billing, dashboard and search |
| Invitation creation/email | Invalidate invitation status, students and class members |
| Invitation acceptance / self-enrollment | Update reviewed result/class response; invalidate student link, classes/sessions, balances and availability as applicable |
| Calendar create/reschedule/cancel | Invalidate calendar ranges, history, upcoming lessons, attendance, financial summaries and search |
| Attendance save | Patch lesson detail; invalidate attendance lists, calendar, billing, dashboard and search |
| Feedback save | Patch lesson roster; invalidate student feedback and search |
| Bill issue/payment/void | Invalidate billing queries and dashboard; preserve revision/conflict handling |
| Prepaid adjustment | Update ledger/overview cache and invalidate other overview keys |
| Chat event | Shared subscription invalidates conversation/unread/search/media prefixes; thread subscription fetches from its last message cursor and merges by client request ID |
| Chat send | Merge the acknowledged message into the cache; preserve pending/failed local messages and explicit idempotent retry |
| Browser class broadcast | Calendar listener invalidates account-scoped classes and calendar ranges |
| Notification read/unread/delete | Cancel in-flight notification reads; patch head/loaded pages and unread count; mark head stale without an immediate redundant read |
| Profile update / renewed credentials | Invalidate the shared `me` query |

Redundant reloads were removed from dialog close/save callbacks where the owning mutation already invalidates the relevant resources. Thread refresh merges against the latest cache so a read started before a send cannot erase its acknowledgement.

## Authentication isolation

Identity changes clear QueryClient synchronously before publishing the new session, increment a cache epoch, and dispose/forget messaging services. Supabase's logout errors leave the existing account intact. Query cancellation and consumed abort signals prevent late read results from restoring old data; an epoch check rejects late mutation results and cache patches. Renewing a token revalidates `me` without changing the account's resource keys. Temporary profile failures retain the prior workspace; explicit denial rejects the cached profile. MFA and recovery behavior remain under the existing guards.

## Measurable changes

- The class prefetch/navigation regression test proves one initial request and **zero extra requests on a fresh revisit**. The old page refreshed on every mount.
- Concurrent query observers share one request; new tests verify both receive the same data and that unrelated account/resource caches are not refetched after a mutation.
- Connected chat reconciliation intervals changed from 30 to 60 seconds: **50% fewer scheduled reconciliation opportunities per connected resource**. The unread indicator reuses an active conversation query instead of separately fetching unread state. Actual database load was not benchmarked.
- Multiple class-card/screen conversation observers share one wildcard subscription; the new integration test verifies a single listener and one list request per event.
- In the modified existing source files, effect calls fell from 54 to 19 and interval calls from four to one. The remaining interval in those files updates the attendance UI clock; server polling is query-managed. The separate obsolete polling helper and media cache were removed.

## Verification and limitations

Existing UI/service integration tests cover class/student CRUD, enrollment/invitation flows, booking, calendar persistence/retry, attendance conflicts, financial operations, feedback, notifications, media, messaging and MFA. Additional query tests cover concurrent observer deduplication, freshness, targeted invalidation, disabled retries, account switching/logout, late results, shared subscriptions and incremental message synchronization.

Live browser sessions against a deployed backend/database were not exercised. The database-backed messaging test remains conditional on its existing test database configuration. Cross-client server changes outside the existing chat and browser-broadcast channels become visible on the next stale mount/reconnect or explicit refresh; this phase adds no new backend event streams. Writes already accepted by a server cannot be undone by clearing a browser cache. The production bundle still produces Vite's large-chunk warning; bundle splitting is outside this migration.

## Final validation results

| Command / check | Result |
| --- | --- |
| `npm run test -w frontend -- --maxWorkers=4` | 46 Node unit tests and 443 Vitest tests across 50 files passed; no skips |
| Backend tests, run by `npm test` | 287 passed, 1 existing database-backed messaging test skipped; no failures |
| `node --test scripts/tests/*.test.mjs` | 8 passed |
| `npm run lint` | Repository scripts, frontend and backend passed with no lint errors/warnings |
| `npm run build` | Frontend email compilation, TypeScript project build, Vite production build, Prisma client generation and backend TypeScript build passed |
| `git diff --check` | Passed |

The uncapped frontend run under concurrent build load hit one existing scheduling test's five-second timeout. The complete suite passed with four workers without increasing timeouts or weakening assertions. There were 784 passing tests overall and one conditional database skip. The frontend bundle is approximately 1.74 MB minified / 523 KB gzip and produces the documented chunk-size warning. No live database smoke test was run.

The new query-specific tests include an in-flight read versus successful cache-patch race in addition to account changes, no-auto-retry checks, invalidation isolation and real-time catch-up. Existing cache/polling tests were rewritten to exercise QueryClient behavior after their old implementations were removed. The full changed-file inventory follows.

## Changed files

`A` = added, `M` = modified, `D` = removed. Most existing test changes only switch rendering to the shared isolated QueryClient test provider; tests with cache-specific assumptions also now wait for observable data or verify freshness reuse.

| Directory | Files |
| --- | --- |
| `.` | `M` [package-lock.json](../package-lock.json) |
| `docs` | `A` [frontend-query-migration.md](../docs/frontend-query-migration.md) |
| `frontend` | `M` [package.json](../frontend/package.json) |
| `frontend/src` | `M` [main.tsx](../frontend/src/main.tsx) |
| `frontend/src/auth` | `M` [auth-provider.tsx](../frontend/src/auth/auth-provider.tsx), `M` [mfa-gate.tsx](../frontend/src/auth/mfa-gate.tsx) |
| `frontend/src/components/common` | `M` [mfa-security.tsx](../frontend/src/components/common/mfa-security.tsx) |
| `frontend/src/components/layout` | `M` [global-search.tsx](../frontend/src/components/layout/global-search.tsx), `M` [notifications.tsx](../frontend/src/components/layout/notifications.tsx) |
| `frontend/src/features/attendance` | `M` [lesson-detail.tsx](../frontend/src/features/attendance/lesson-detail.tsx) |
| `frontend/src/features/classes` | `M` [class-code-dialog.tsx](../frontend/src/features/classes/class-code-dialog.tsx), `M` [class-form-dialog.tsx](../frontend/src/features/classes/class-form-dialog.tsx), `M` [class-list.ts](../frontend/src/features/classes/class-list.ts), `M` [class-schedule-fields.tsx](../frontend/src/features/classes/class-schedule-fields.tsx) |
| `frontend/src/features/dashboard` | `M` [trends-section.tsx](../frontend/src/features/dashboard/trends-section.tsx), `M` [use-section.ts](../frontend/src/features/dashboard/use-section.ts) |
| `frontend/src/features/lesson-notes` | `M` [lesson-notes.tsx](../frontend/src/features/lesson-notes/lesson-notes.tsx), `M` [tutor-feedback.tsx](../frontend/src/features/lesson-notes/tutor-feedback.tsx) |
| `frontend/src/features/messaging` | `M` [ai-reply-dialog.tsx](../frontend/src/features/messaging/ai-reply-dialog.tsx), `M` [api-messaging-service.ts](../frontend/src/features/messaging/api-messaging-service.ts), `M` [attachment-image.tsx](../frontend/src/features/messaging/attachment-image.tsx), `M` [class-chat-link.tsx](../frontend/src/features/messaging/class-chat-link.tsx), `M` [composer.tsx](../frontend/src/features/messaging/composer.tsx), `M` [info-panel.tsx](../frontend/src/features/messaging/info-panel.tsx), `D` [media-cache.ts](../frontend/src/features/messaging/media-cache.ts), `M` [media-grid.tsx](../frontend/src/features/messaging/media-grid.tsx), `M` [messages-screen.tsx](../frontend/src/features/messaging/messages-screen.tsx), `M` [messaging-service.ts](../frontend/src/features/messaging/messaging-service.ts), `M` [new-chat-dialog.tsx](../frontend/src/features/messaging/new-chat-dialog.tsx), `A` [queries.ts](../frontend/src/features/messaging/queries.ts), `D` [use-polling.ts](../frontend/src/features/messaging/use-polling.ts), `M` [use-thread.ts](../frontend/src/features/messaging/use-thread.ts), `M` [use-unread-messages.ts](../frontend/src/features/messaging/use-unread-messages.ts) |
| `frontend/src/features/profile` | `M` [profile-form.tsx](../frontend/src/features/profile/profile-form.tsx), `M` [tutor-profile-button.tsx](../frontend/src/features/profile/tutor-profile-button.tsx) |
| `frontend/src/features/student-portal` | `M` [join-code-dialog.tsx](../frontend/src/features/student-portal/join-code-dialog.tsx), `M` [link-prompt.tsx](../frontend/src/features/student-portal/link-prompt.tsx), `A` [queries.ts](../frontend/src/features/student-portal/queries.ts) |
| `frontend/src/features/students` | `M` [enrollments-dialog.tsx](../frontend/src/features/students/enrollments-dialog.tsx), `M` [invite-dialog.tsx](../frontend/src/features/students/invite-dialog.tsx) |
| `frontend/src/features/tuition` | `M` [prepaid-details.tsx](../frontend/src/features/tuition/prepaid-details.tsx), `M` [prepaid-sessions.tsx](../frontend/src/features/tuition/prepaid-sessions.tsx), `M` [tuition-api.ts](../frontend/src/features/tuition/tuition-api.ts) |
| `frontend/src/hooks` | `A` [use-server-query.ts](../frontend/src/hooks/use-server-query.ts) |
| `frontend/src/layouts` | `M` [tutor-layout.tsx](../frontend/src/layouts/tutor-layout.tsx) |
| `frontend/src/lib` | `A` [query-client.ts](../frontend/src/lib/query-client.ts) |
| `frontend/src/pages` | `M` [status-page.tsx](../frontend/src/pages/status-page.tsx) |
| `frontend/src/pages/auth` | `M` [onboarding.tsx](../frontend/src/pages/auth/onboarding.tsx) |
| `frontend/src/pages/invite` | `M` [accept-invitation.tsx](../frontend/src/pages/invite/accept-invitation.tsx) |
| `frontend/src/pages/student` | `M` [balance.tsx](../frontend/src/pages/student/balance.tsx), `M` [class-detail.tsx](../frontend/src/pages/student/class-detail.tsx), `M` [classes.tsx](../frontend/src/pages/student/classes.tsx), `M` [schedule.tsx](../frontend/src/pages/student/schedule.tsx) |
| `frontend/src/pages/tutor` | `M` [attendance.tsx](../frontend/src/pages/tutor/attendance.tsx), `M` [calendar.tsx](../frontend/src/pages/tutor/calendar.tsx), `M` [class-members.tsx](../frontend/src/pages/tutor/class-members.tsx), `M` [classes.tsx](../frontend/src/pages/tutor/classes.tsx), `M` [dashboard.tsx](../frontend/src/pages/tutor/dashboard.tsx), `M` [students.tsx](../frontend/src/pages/tutor/students.tsx), `M` [tuition.tsx](../frontend/src/pages/tutor/tuition.tsx) |
| `frontend/src/services` | `M` [class-service.ts](../frontend/src/services/class-service.ts) |
| `frontend/tests` | `M` [accept-invitation.test.tsx](../frontend/tests/accept-invitation.test.tsx), `M` [ai-reply-authorization.test.tsx](../frontend/tests/ai-reply-authorization.test.tsx), `M` [ai-reply.test.tsx](../frontend/tests/ai-reply.test.tsx), `M` [archive-student.test.tsx](../frontend/tests/archive-student.test.tsx), `M` [attendance-api.test.tsx](../frontend/tests/attendance-api.test.tsx), `M` [attendance-matrix.test.tsx](../frontend/tests/attendance-matrix.test.tsx), `M` [attendance.test.tsx](../frontend/tests/attendance.test.tsx), `M` [auth-controls.test.tsx](../frontend/tests/auth-controls.test.tsx), `M` [avatar.test.tsx](../frontend/tests/avatar.test.tsx), `M` [calendar-api-integration.test.tsx](../frontend/tests/calendar-api-integration.test.tsx), `M` [chat-avatars.test.tsx](../frontend/tests/chat-avatars.test.tsx), `M` [class-code.test.tsx](../frontend/tests/class-code.test.tsx), `M` [class-members.test.tsx](../frontend/tests/class-members.test.tsx), `M` [classes-cover.test.tsx](../frontend/tests/classes-cover.test.tsx), `M` [composer-drafts.test.tsx](../frontend/tests/composer-drafts.test.tsx), `M` [correction-requests.test.tsx](../frontend/tests/correction-requests.test.tsx), `M` [dashboard-charts.test.tsx](../frontend/tests/dashboard-charts.test.tsx), `M` [dashboard-page.test.tsx](../frontend/tests/dashboard-page.test.tsx), `M` [enrollments-dialog.test.tsx](../frontend/tests/enrollments-dialog.test.tsx), `M` [global-search.test.tsx](../frontend/tests/global-search.test.tsx), `M` [header-account-menu.test.tsx](../frontend/tests/header-account-menu.test.tsx), `M` [lesson-notes.test.tsx](../frontend/tests/lesson-notes.test.tsx), `M` [media-cache.test.tsx](../frontend/tests/media-cache.test.tsx), `M` [messages-unread.test.tsx](../frontend/tests/messages-unread.test.tsx), `M` [messaging-pages.test.tsx](../frontend/tests/messaging-pages.test.tsx), `M` [messaging-polling.test.tsx](../frontend/tests/messaging-polling.test.tsx), `M` [messaging-screen.test.tsx](../frontend/tests/messaging-screen.test.tsx), `M` [mfa.test.tsx](../frontend/tests/mfa.test.tsx), `M` [notifications.test.tsx](../frontend/tests/notifications.test.tsx), `M` [onboarding.test.tsx](../frontend/tests/onboarding.test.tsx), `M` [profile-form.test.tsx](../frontend/tests/profile-form.test.tsx), `A` [query-auth.test.tsx](../frontend/tests/query-auth.test.tsx), `A` [query-cache.test.tsx](../frontend/tests/query-cache.test.tsx), `M` [recovery-session.test.tsx](../frontend/tests/recovery-session.test.tsx), `M` [scheduling.test.tsx](../frontend/tests/scheduling.test.tsx), `M` [settings-page.test.tsx](../frontend/tests/settings-page.test.tsx), `M` [sidebar-collapse.test.tsx](../frontend/tests/sidebar-collapse.test.tsx), `M` [sign-in.test.tsx](../frontend/tests/sign-in.test.tsx), `M` [student-portal.test.tsx](../frontend/tests/student-portal.test.tsx), `M` [student-tutor-avatar.test.tsx](../frontend/tests/student-tutor-avatar.test.tsx), `M` [students-page.test.tsx](../frontend/tests/students-page.test.tsx), `A` [test-utils.tsx](../frontend/tests/test-utils.tsx), `M` [tutor-profile.test.tsx](../frontend/tests/tutor-profile.test.tsx), `M` [tutor-tuition.test.tsx](../frontend/tests/tutor-tuition.test.tsx), `M` [week-grid.test.tsx](../frontend/tests/week-grid.test.tsx) |
