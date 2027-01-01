# Supabase Auth setup

1. Create/select the Supabase project. Enable the email/password provider and **Confirm email** under Authentication settings. Configure the password policy to require at least 8 characters, uppercase and lowercase letters, a number, and a special character. The registration form validates these requirements; apply the same policy in Supabase to enforce it for direct Auth API requests. Spaces alone do not satisfy the special-character requirement. Configure production SMTP for delivery.
2. Set the Site URL to the frontend origin. Allow `http://localhost:5173/sign-in` locally and the exact production `/sign-in` URL as redirect URLs. Verification links return to this page; the Supabase SDK consumes the confirmation session. Host the SPA with a fallback to `index.html`.
3. Copy `frontend/.env.example` and `backend/.env.example` to `.env` in their respective directories. Set both Supabase URLs to the same project and use its publishable (or legacy anon) key. Never place database passwords, secret keys or service role keys in `VITE_*` variables. This implementation needs no Supabase service role key.
4. Set backend `DATABASE_URL` to the same project's session pooler URL. Use a trusted server database credential that can access application tables despite RLS; keep it exclusively on the backend. Set `CLIENT_ORIGIN` and `VITE_SERVER_ORIGIN` for the deployment.
5. Run `npm install`, `npm run prisma:generate -w backend`, and `npm run db:deploy -w backend` to apply the reviewed existing migrations. They already provide `app_users`, its foreign key to `auth.users`, RLS, and immutable ID/role enforcement. No additional schema is needed.
6. Run `npm run dev`. Register a Tutor and Student, open each verification email, sign in, reload to check persistence, and sign out. Check that each account is redirected to its own workspace and cannot open the other's routes.

## Trust boundary

Credentials go directly from the browser to Supabase Auth. Supabase manages hashing, tokens, persistence, refresh and logout. Backend `GET /api/me` verifies the Bearer token using `auth.getUser(token)`, rejects anonymous/unconfirmed email identities, and creates the application profile after verification. It returns `{ profile: { id, fullName, role, avatarPath, bio, credentialSummary, timeZone } }`. Owners edit the editable fields through `PATCH /api/me`; role and id are never editable. Responses are not cached.

Registration metadata supplies only the initial full name and chosen account type. Both Tutor and Student are public self-registration roles. After creation, `app_users.role` is authoritative; metadata changes do not update it. Unique ID plus atomic upsert with an empty update makes concurrent/repeated bootstrap requests idempotent. The existing database trigger also prevents role changes. Student identity creation does not create tutor-owned student roster records or invitation links.

Future protected backend routes must use `authenticate` followed by `requireRole("TUTOR")` or `requireRole("STUDENT")`, plus resource ownership checks. Frontend guards provide navigation, while backend middleware enforces access. No registration, login, refresh or logout proxy endpoints exist.

Errors: 401 missing/invalid token; 403 unverified email or forbidden role; 422 incomplete initial profile metadata; 503 provider/database failure. The client offers profile retry and sign-out. Changing browser storage or user metadata cannot grant a database role.

## Verification

`npm test` runs backend HTTP and service tests without external credentials. `npm run lint` and `npm run build` run workspace checks. Actual email delivery, confirmation redirects, SDK refresh across expiry, and deployed database permissions require the configured project's manual smoke flow above.

Dependency audit currently reports three high severity findings in the Prisma CLI dependency chain (`effect` via `@prisma/config`). The suggested automatic fix downgrades Prisma across a major version, so it was not applied as part of authentication.

## Google OAuth configuration

### Google Cloud Console

1. Create or select a Google Cloud project. In Google Auth Platform, configure branding, audience, support email, and authorized domains for the production app. For an external app in Testing, add the Google accounts used for verification as test users; publish the consent configuration when ready for production.
2. Configure basic identity scopes only: `openid`, `email`, and `profile`. No Google API access, offline access, or Google refresh tokens are required by this app.
3. Create an OAuth client of type **Web application**. Add `http://localhost:5173` and the exact production frontend origin (for example `https://app.example.com`) as authorized JavaScript origins.
4. Add the **Supabase provider callback**, copied from Supabase Authentication > Providers > Google, as an authorized redirect URI. For hosted Supabase this is normally `https://<project-ref>.supabase.co/auth/v1/callback`. For the currently targeted project it is `https://sbayyshiffgpvklsnfke.supabase.co/auth/v1/callback`; confirm this in its dashboard. A Supabase custom auth domain requires the callback shown for that domain. This Google redirect is distinct from the frontend callback below.

### Supabase dashboard

1. Enable Google under Authentication > Providers. Save the Google OAuth client ID and client secret **only in Supabase provider configuration**. Do not put the secret in frontend environment variables, application source, or the browser. No new application environment variables are needed.
2. Under Authentication > URL Configuration set Site URL to the production frontend origin. Add these exact Redirect URLs for the environments you use:

| Environment | OAuth app redirect | Email confirmation redirect |
| --- | --- | --- |
| Development | `http://localhost:5173/auth/callback` | `http://localhost:5173/sign-in` |
| Production example | `https://app.example.com/auth/callback` | `https://app.example.com/sign-in` |

Replace the production example with the real deployed origin. If Vite uses another port or hostname, explicitly allow that origin's callback and use it consistently. Start and finish PKCE sign-in in the same browser and origin. Configure the production SPA host to serve `index.html` on `/auth/callback` and `/onboarding` as well as existing routes. Prefer exact production redirect URLs over wildcards.

### Application behavior

Both authentication pages offer **Continue with Google**. `signInWithOAuth()` sends the basic identity scopes and returns to the current origin's `/auth/callback`. The existing Supabase client uses PKCE and `detectSessionInUrl`; the SDK exchanges the authorization code automatically during initialization. The auth provider waits for SDK initialization/session restoration, then loads `/api/me`. The callback component does not exchange the code a second time. Supabase continues to manage persistence, refresh, and sign-out for both login methods. Email confirmation still uses the existing `/sign-in` redirect; test that flow after enabling PKCE too.

A verified Google identity without valid initial profile metadata receives 422 from the existing backend initializer. The UI sends it to `/onboarding`, prefills its available name, and requires an explicit Tutor/Student choice and a name of 1?100 characters. `auth.updateUser()` saves the initial metadata; the client retries `/api/me`, which creates the profile through the same atomic upsert used for email registration. A failed profile save can be retried; onboarding can be resumed after reloading or signing in again. Other profile failures show retry/sign-out controls instead of granting access.

Returning users are looked up by Supabase user ID before registration metadata is read. Existing names and roles remain unchanged. Supabase performs its supported automatic identity linking; the app neither searches by email to merge accounts nor creates a second profile for another provider. The primary key on `app_users.id` remains the uniqueness boundary. An existing email account linked by Supabase therefore keeps its application profile. Accounts that Supabase does not link remain distinct identities; there is no custom merge behavior.

Cancellation/denial returns a readable message on the callback, with a link to restart sign-in. Initialization failures (including invalid/expired code or missing PKCE verifier) and a missing restored session show recovery guidance. Callback errors are rendered as fixed text rather than raw provider descriptions; tokens, codes, and provider details are not logged. Closing Google's tab or navigating Back cannot deliver a cancellation callback; returning to the sign-in page allows a fresh attempt.

### Manual OAuth verification

1. With a new Google test user, choose Continue with Google from `/sign-in`. Confirm the requested permissions are basic identity only. Complete consent; verify `/onboarding` appears and no business page is accessible before completion. Direct business API calls should return 422.
2. Submit without a role/name, with a whitespace-only name, and with an overlong name. Check accessible validation. Complete as Tutor; confirm tutor navigation and one `app_users` row with the Supabase UUID. Repeat with another fresh Google account as Student; verify student navigation and Tutor API/route denial.
3. Sign out and return with Google. Verify onboarding is skipped, name/role remain unchanged, and the row count stays the same. Reload the workspace and callback route to verify restoration. Leave the app open across token expiry and verify SDK refresh; sign out and check protected navigation.
4. Create and verify an email/password account using an eligible matching Google email. Sign in with Google and verify Supabase's identities share the same auth user ID and the existing app profile/role is preserved. Verify email/password sign-in still works. Do not manually merge rows.
5. Deny Google consent; verify cancellation text and restart link. Test an expired/reused code, missing browser PKCE verifier, and direct `/auth/callback` without a session. Verify errors and no business access. Repeat with browser Back and a fresh sign-in attempt.
6. Reload or sign out during onboarding, then resume it. Simulate a backend outage and a failed Supabase metadata update; verify errors/retry, no duplicate row, and no premature business access. Repeat successful onboarding in two tabs to check idempotency.
7. Check both authentication pages and onboarding on narrow screens and with keyboard-only navigation, labels, focus, loading announcements, and error announcements. Repeat the sign-in/confirmation flows on the production origin with its exact allowlisted redirect URLs.

Automated tests cover OAuth options, callback error parsing, onboarding validation, incomplete-user business denial, completion through the existing initializer, and role preservation for a linked/returning identity. Real Google consent, Supabase linking, PKCE exchange and automatic refresh require the configured manual flow above.

References: [Supabase Google provider](https://supabase.com/docs/guides/auth/social-sign-in/auth-google), [redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls), [identity linking](https://supabase.com/docs/guides/auth/auth-identity-linking).

### Files changed for Google OAuth

- Frontend authentication: `frontend/src/lib/supabase.ts`, `frontend/src/auth/auth-context.ts`, `frontend/src/auth/auth-provider.tsx`, `frontend/src/auth/protected-route.tsx`, and new `frontend/src/auth/oauth.ts`.
- Pages and routing: `frontend/src/pages/auth/sign-in.tsx`, new `frontend/src/pages/auth/oauth-callback.tsx`, new `frontend/src/pages/auth/onboarding.tsx`, and `frontend/src/routes/app-routes.tsx`.
- API error handling: `frontend/src/services/api.ts`.
- Backend initializer guidance and tests: `backend/src/services/profile-service.ts`, `backend/src/tests/auth.test.ts`.
- Frontend tests: new `frontend/tests/oauth.test.ts`.
- Documentation: `docs/supabase-auth.md`, `docs/api-contract.md`.

No database migration, additional privileged credential, or custom identity merge endpoint is required.

## Gmail SMTP and password management

See [email delivery and password management](auth-email-password.md) for branded templates, dashboard configuration, recovery routes, reauthentication, and manual checks.

## Continue with Google

Both sign-in and registration offer **Continue with Google**, using `/auth/callback`. Existing application profiles continue to their workspace with their saved role. When no application profile exists, the API returns 422 requesting role selection and the callback goes directly to onboarding. There is no separate Google registration intent or intermediate create-account step. Google may create a Supabase Auth identity during OAuth; that identity alone does not grant application access.

New Google users must explicitly choose Tutor or Student in onboarding. Saving onboarding metadata is followed by authenticated `POST /api/me/profile` to initialize the application profile idempotently. Google profile reads never create profiles, even if stale metadata contains an account type. Verified email registrations continue to initialize from their signup metadata. Old callbacks with either intent query parameter also use this unified flow.

**Allow the exact callback URL for each frontend origin in Supabase:**

- `http://localhost:5173/auth/callback`
- `https://YOUR-FRONTEND/auth/callback`

Keep the existing email/recovery redirects. Google's own redirect stays the Supabase `/auth/v1/callback` URL. If the application callback is not allowlisted, Supabase can redirect to the Site URL instead, bypassing the intended callback page. Check the final browser URL when verifying this in the configured project.

Manual regression: use a new Google identity on **Continue with Google** from each auth screen. Confirm it opens role selection without a create-account error or an `app_users` row yet. Choose Student, finish onboarding, and confirm exactly one Student row. Returning Google users should go to their workspace with the same role. Email/password submission still calls only `signInWithPassword`; incorrect credentials remain generic because Supabase does not disclose whether the email exists.

## Password form and restored sessions

The sign-in page does not redirect merely because a profile is restored from browser storage. It shows the current account and an explicit Continue button. Email/password navigation requires a successful `signInWithPassword()` result and a profile with the same user ID. Failed/unknown credentials remain visible even if a previous Google session loads late. Supabase does not distinguish a nonexistent email from an incorrect password; the form reports that no account matches the credentials and offers registration.

The Google button is outside the password form and has its own loading state. Enter in the password field submits only password login. DOM interaction tests cover button clicks, Enter submission, a late restored Tutor profile during a failed login, successful identity matching, and explicit continuation of an existing session. These tests mock Supabase; real credential and Google flows still need manual verification.
