# In-app notifications

The top-right bell with a red unread-count badge fetches on mount, every 45 seconds while the tab is visible and online, when opened, and when returning to the tab/online. No refresh button. Failed requests preserve the list and offer Retry. Older items are paginated. Read state is persisted per authenticated recipient.

Source actions and outbox events commit together. The backend process starts a five-second non-overlapping retry worker. Delivery locks each pending event, skips concurrent workers, and deduplicates by outbox/recipient. Existing scheduling and billing inline delivery remains supported; failed pending deliveries are retried. No historical events are manufactured for accounts linked later.

## Events connected

- Student self-enrollment: tutor receives an update pointing to the learner record.
- Tutor enrollment: linked learner accounts receive an update opening class details.
- Fixed lesson creation, rescheduling, cancellation, make-up: affected linked accounts receive the existing scheduling notifications, grouped per confirmed action.
- Bill issuance/payment recording: affected linked accounts receive the existing billing notifications.

## Current limitations and reasons

- Student private booking/cancellation still uses mock portal services. There is no durable booking transaction to attach an outbox event to. Tutor booking notifications must wait for that backend.
- Student schedule and balance pages still use mock session/financial data. Schedule and billing notifications open the corresponding page, but cannot honestly open the real affected lesson or bill yet. Implement authorized student session/bill endpoints and real data integration before adding record-level deep links.
- Enrollment end and class archival currently do not implement the full transactional cancellation of affected future bookings. Notifications for those cancellations must be attached to that future source implementation, rather than claiming cancellations occurred.
- Attendance, profile edits, messages, and reminders are outside the UC24 initial event set. Messaging/reminder lifecycle delivery is not implemented.
- An unlinked learner has no authenticated notification recipient; use the existing invitation flow.

## API

GET /api/notifications returns 20 newest items, unreadCount, nextCursor. Pass before=nextCursor for older items. PATCH /api/notifications/:id/read and PATCH /api/notifications/read-all persist reads. Ownership is derived exclusively from authenticated response locals; other recipients cannot list or mutate these rows. Authentication middleware disables caching.

Per-item actions: mark read/unread and delete. Deletion sets deleted_at and hides the item from lists/counts while preserving its delivery deduplication record, preventing retry delivery from resurrecting deleted notifications. Apply migration 20261227000001_notification_deletion before deploying.

## Welcome notification

Migration 20261227000002_welcome_notifications backfills one welcome per existing app_users account and installs an AFTER INSERT trigger for future accounts. Welcome creation is atomic with account creation, bypasses the retry worker, and uses a unique welcome:v1:<account ID> event key. Reading/deleting a welcome does not create another. Tutor clicks open the dashboard; student clicks open Classes. Auth identities without an application profile receive their welcome when verification/onboarding creates that profile.
