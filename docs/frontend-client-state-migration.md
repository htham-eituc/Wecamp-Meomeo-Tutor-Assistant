# Shared client-state migration to Zustand

This phase builds on the [TanStack Query migration](frontend-query-migration.md). The earlier, uncommitted server-state work was preserved. The file inventory below describes only the additional client-state changes in this phase.

## Audit and boundaries proposed before implementation

The audit covered remaining `useState` calls, reducers, application Context providers, module-scoped state, persistence, layout callbacks, feature props and their consumers. There are no application `useReducer` calls. The remaining application Context is `AuthContext`; React Router and QueryClient providers also retain their existing responsibilities.

| State / dependencies | Decision and reason |
| --- | --- |
| Theme choice and desktop sidebar collapse, consumed through shared hooks and both role layouts | Use one appearance-preferences store. These are device preferences with a common lifetime; independent hook state can drift between simultaneous consumers. |
| Composer rich-document input and selected photo, previously held in a hand-written external store keyed by service/conversation | Use separate vanilla Zustand store instances per conversation/service. This state must survive switching threads, remain isolated across accounts, and support selective subscriptions. |
| Auth Context, Supabase session/recovery subscription and TanStack `me` profile query | Keep. Context is an appropriate lifecycle/injection boundary, and copying the queried profile or credentials into Zustand would introduce a second authority. |
| Mobile navigation open state and Header/Sidebar callbacks | Keep local to each layout. The two children have one owner and one-hop callbacks; no deeper prop drilling warrants a global store. |
| Messaging selection, search/filter, info panel, new-chat dialog, focused message, announcements and toasts | Keep in their current components. Their state belongs to one screen/thread and its immediate children. No new cross-screen lifetime is needed. |
| Calendar date/view/filter/agenda pagination and URL-backed attendance navigation | Keep in their current owner and URL. Moving them into a shared store would couple tutor/student pages and duplicate URL authority. |
| Student/class forms, enrollment/invitation review, billing drafts, attendance drafts, feedback guards, AI reply drafts | Keep local. Unsaved values, validation/conflict state and confirmations are tied to a particular form or lesson. The existing attendance draft WeakMap is an editor-lifecycle aid, not a subscribed cross-component store. |
| Menus, dialogs, drag state, formula selection, focus refs, viewport hooks | Keep in React or their existing browser hooks. These are local interactions/environment observations. |
| Notification data, conversations, messages, media, unread state, profiles, billing and all other server records | Keep entirely in TanStack Query. No query keys, QueryClient policies, API payloads or backend behavior were changed for this phase. |
| Invitation resume paths, recovery markers and credential flows | Keep under the existing auth helpers. These have explicit security/lifecycle rules and are not general persisted application preferences. |

Implementation followed these boundaries: shared preferences first, composer drafts next, identity reset integration, then synchronization/resource-lifetime tests and full verification. No Context provider or layout callback was removed merely to increase Zustand usage.

## Store responsibilities

### Appearance preferences

`frontend/src/stores/appearance-store.ts` owns only:

- `themeChoice`: explicit `light`/`dark`, or `null` when the user has made no choice.
- `sidebarCollapsed`: the desktop navigation preference.
- Stable actions to toggle those choices.

The effective light-default theme is computed in the selector; it is not stored alongside `themeChoice`. `useTheme` and `useSidebarCollapse` preserve their existing public interfaces but subscribe to individual fields/actions using `useStore`. Changing the sidebar preference does not rerender theme-only consumers, and vice versa.

Zustand's persistence middleware uses a custom storage adapter to retain the existing plain-string keys, `meodesk-theme-choice` and `meodesk.sidebar.collapsed`. There is no second JSON preference record or duplicated storage. The adapter validates the two stored values, ignores malformed values, removes the obsolete system-theme key, and tolerates blocked browser storage. Choosing sidebar collapse does not turn the default light theme into an explicit theme choice.

Only the two preference fields pass through `partialize`; actions and private feature state are excluded. The bootstrap and hydration paths apply the current theme before the app renders. These device-level preferences deliberately survive logout/account switching. The implementation follows Zustand's documented [custom persistence and partial persistence APIs](https://zustand.docs.pmnd.rs/reference/middlewares/persist) and [field/action selector guidance](https://zustand.docs.pmnd.rs/learn/guides/auto-generating-selectors).

### Composer drafts

`frontend/src/features/messaging/composer-drafts.ts` now uses `createStore` from `zustand/vanilla` and React's Zustand `useStore` bindings. Named drafts are scoped by the existing user-specific `MessagingService` identity and conversation ID. Each store holds only unsent editor input and selected-photo interaction state.

The temporary upload handle is part of the selected draft attachment, needed for the next send command. It is not a copy of a cached message, media list or canonical server entity. Uploads and sends still execute through the existing TanStack mutation actions; the stores import no API client or QueryClient and perform no network work.

There is no persistence middleware for drafts. Document and photo subscriptions are separate. A photo-only observer does not rerender for document edits, and an observer of a different conversation receives no update. Action subscriptions also select stable individual functions. The old listener `Set`, custom notification/snapshot implementation and application-level `useSyncExternalStore` call were removed.

Composer text is computed from the shared rich document, eliminating the redundant local text copy and its synchronization writes. Tiptap remains the editor engine. An effect applies genuinely different shared documents with `emitUpdate: false`, avoiding feedback loops and preserving the cursor on the originating editor. Two mounted editors for one conversation now synchronize content and send-button eligibility; sending clears both.

## Reset and resource lifecycle

`AuthProvider` invokes `resetComposerDrafts` in the same synchronous identity-change block that already clears QueryClient and disposes messaging services, before publishing the new session. The registry is replaced, private document/photo state is cleared, preview object URLs are revoked, and old setters are disabled. Late upload callbacks therefore cannot restore the prior account's draft.

A failed logout retains drafts and the signed-in account. Token renewal for the same user retains drafts. Preference stores are not part of the private reset. Drafts without a conversation ID are local to their editor; their preview resources are released on unmount. Deferred cleanup accounts for React StrictMode's immediate effect replay, so development mode does not disable a live editor.

Preview URLs are also revoked on photo replacement/removal. Named unsent drafts intentionally remain in memory while navigating between conversations; sending/removing an attachment or ending the account session releases the associated photo preview.

## Removed complexity and measured behavior

- Three redundant/local `useState` sources were removed: per-hook theme, per-hook desktop-collapse preference, and Composer's derived plain text. Other local component state was retained intentionally.
- One hand-written subscribed external store was replaced by Zustand. There are no remaining application-level `useSyncExternalStore` calls.
- Two focused store responsibilities replace neither the server cache nor the auth provider. No global catch-all UI store was introduced.
- Tests verify that sidebar updates cause zero extra theme-consumer renders, theme updates cause zero extra sidebar-consumer renders, document edits cause zero photo-only observer renders, and edits in one conversation cause zero renders of an unrelated conversation observer.
- Tests exercise actual simultaneous Tiptap editors, rather than only asserting store values. Existing draft restoration, rich formatting, upload completion during navigation and account-service isolation tests remain in place.
- Persistence tests assert the exact two preference keys and prove that private draft writes do not touch browser storage. Reset tests cover private preview cleanup and rejection of old setters/upload completions.

These are bounded behavioral measurements, not a claim of an application-wide rendering or network-performance improvement. The TanStack Query request policy was deliberately left unchanged.

## Validation

| Command / check | Result |
| --- | --- |
| `npm run test -w frontend -- --maxWorkers=4` | 46 Node unit tests and 453 Vitest tests in 51 files passed |
| `npm run test -w backend` | 287 passed, one existing conditional database-backed messaging test skipped |
| `node --test scripts/tests/*.test.mjs` | Eight passed |
| `npm run lint` | Repository scripts, frontend and backend passed with no lint errors/warnings |
| `npx tsc -b frontend/tsconfig.app.json --pretty false` | Passed |
| `npm run build` | Email compilation, frontend TypeScript project build, Vite production build, Prisma client generation and backend TypeScript compilation passed |
| `git diff --check` | Passed |

Overall: **794 passing tests, one existing conditional database skip**. Ten new client-store tests were added, and the four existing auth integration tests gained draft/preference reset assertions. The frontend suite uses four workers for consistent timing on this Windows workspace; test timeouts and assertions were not relaxed.

The build reports the existing large-chunk warning (approximately 1.74 MB minified / 524 KB gzip for the main JavaScript chunk). No live database/browser multi-client smoke test was run. Backend client generation is part of the existing build and made no database configuration or schema changes.

## Changed files in this phase

| File | Change |
| --- | --- |
| [frontend/package.json](../frontend/package.json), [package-lock.json](../package-lock.json) | Add Zustand and lock its dependency resolution |
| [appearance-store.ts](../frontend/src/stores/appearance-store.ts) | New appearance store and compatible preference persistence adapter |
| [use-theme.ts](../frontend/src/hooks/use-theme.ts), [use-sidebar-collapse.ts](../frontend/src/hooks/use-sidebar-collapse.ts) | Replace per-hook state with primitive/action selectors |
| [theme.ts](../frontend/src/lib/theme.ts), [main.tsx](../frontend/src/main.tsx) | Keep DOM theme application; remove obsolete standalone preference I/O and bootstrap from the store |
| [composer-drafts.ts](../frontend/src/features/messaging/composer-drafts.ts) | Replace the custom external store; add private reset, disposal guards and preview cleanup |
| [composer.tsx](../frontend/src/features/messaging/composer.tsx) | Derive text and synchronize editor content with the shared draft |
| [auth-provider.tsx](../frontend/src/auth/auth-provider.tsx) | Reset private drafts on identity changes |
| [client-stores.test.tsx](../frontend/tests/client-stores.test.tsx) | New store, persistence, selector, shared-editor, reset and StrictMode regressions |
| [query-auth.test.tsx](../frontend/tests/query-auth.test.tsx) | Extend auth integration checks to private drafts and retained device preferences |
| [composer-drafts.test.tsx](../frontend/tests/composer-drafts.test.tsx) | Dispose test drafts between cases while retaining existing behavior assertions |
| [sidebar-collapse.test.tsx](../frontend/tests/sidebar-collapse.test.tsx), [header-account-menu.test.tsx](../frontend/tests/header-account-menu.test.tsx) | Rehydrate singleton preferences after test storage setup |
| [frontend-client-state-migration.md](frontend-client-state-migration.md) | Audit, decisions, inventory and verification report |

## Remaining limits and recommendations

Keep the local state and Context boundaries identified in the audit. Add a new feature store only when real consumers need a common client-state owner or longer lifetime; derive displayed/computed values in selectors rather than storing copies.

Drafts remain in memory and are lost on a full page reload, matching the existing behavior. Unsent photos consume memory while retained between conversations; there is intentionally no automatic eviction that could discard work. Preference synchronization covers components in one browser runtime and hydration on a new load; no new cross-tab storage-event listener was introduced. The app remains a browser-rendered SPA; an SSR adoption would need per-request store creation and hydration review.

Live multi-client testing against a deployed backend/database was not performed. The existing conditional database test and production bundle warning are documented with the final validation results. Backend/database configuration and all TanStack Query server-state responsibilities were preserved.
