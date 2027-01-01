# Deployment verification record

Date: 2027-01-01, Asia/Saigon. Work prepared on `feat/deploy` after the OCR merge.

## Configuration present in the repository

| Area | Configured behavior | External action still required |
| --- | --- | --- |
| GitHub CI | Existing workflow now runs lint, frontend/backend/tooling tests, production builds and Python OCR contracts on PRs to `main` and pushes to `main` | Push/open a PR and observe the actual hosted Actions run |
| Merge policy | Exact required check names and approval settings documented; PR template requests migration evidence | Apply/update GitHub branch protection or ruleset; files cannot enforce repository settings |
| Frontend | Root Vercel config, monorepo build/output, SPA routing, production alias `meodesk.memeo.id.vn` | Connect Vercel Git integration, set `main`, secrets/public environment values, domain ownership and DNS |
| Backend | Render Blueprint; CI deploys the tested SHA after both quality jobs succeed, polls deployment status, then runs smoke checks | Create/configure Render service, production Actions environment, API secret and deployment variables; prepare database before enabling |
| Backend health | Fast `/health/live` for Render; separate database-backed `/health` for readiness and exact-SHA smoke | Verify real Free-instance startup and the shared database connection |
| Frontend smoke | Successful Vercel deployment events and manual workflow dispatch check HTML, SPA navigation and JavaScript | Confirm provider event delivery; add preview protection bypass if needed |
| Database | No automated migration hook; explicitly approved workstation-only migration procedure for the existing shared project | Confirm backup, review status at release SHA, obtain approval before any change; no separate staging project |
| OCR | Source/contracts and independent manual image workflow retained; hosted OCR excluded and `OCR_ENABLED=false` | No OCR deployment or purchase required for this Free plan |

See [deployment.md](deployment.md) for the exact settings and commands. The optional backend domain is `api.meodesk.memeo.id.vn`; the actual Render HTTPS address also works when configured consistently.

## Checks executed locally

| Check | Result |
| --- | --- |
| `npm ci` | Passed with the committed lockfile |
| Prisma client generation | Passed; no database migration was run |
| Application and deployment-tooling lint | Passed on Node 26.15.1; application lint also passed on the laptop's Node 24.11.0 |
| Frontend unit tests | 46 passed |
| Frontend component tests | 387 passed across 45 files |
| Backend tests | 268 passed, one opt-in live database test skipped |
| Deployment tooling tests | Six passed: exact-SHA deployment/polling, provider failures, migration guards, backend smoke failures and frontend asset/host validation |
| OCR tests, existing WSL Python 3.12 environment | 17 passed; fake engines/configuration/geometry checks, no model loading or new accuracy claim |
| Workflow syntax and semantics | All three workflows passed official `actionlint` v1.7.12; the temporary binary was checked against the release checksum |
| Render and Vercel configuration | Passed validation of configured fields against their published JSON schemas using a Draft 7 validator |
| OCR Compose variants | CPU/development, GPU and production image override all passed `docker compose config --quiet` |
| Frontend/backend production builds | Passed on Node 26.15.1 and Node 24.11.0 with fixture public frontend values and an unreachable database URL; this is build evidence, not a live connection test |

The local checks deliberately use fake/unreachable database/auth values, do not call Gemini, and do not apply production migrations. The existing Python environment was reused; its historical installation/model smoke results are separate from these CI contract checks.

The system Node executable is 24.11.0. An integrity-verified Node 26.15.1 binary was downloaded into the ignored workspace npm cache without changing the system installation. All application/tooling tests, lint and both builds passed on Node 26.15.1, matching the major runtime configured for CI and providers. The application suite and builds also passed on the system Node 24 runtime. Test counts above describe one suite run, not duplicated counts across runtimes.

Non-blocking observations: dependency installation reported 19 existing npm advisories (14 moderate, five high); no dependency upgrades were included. The frontend build reported its existing large JavaScript chunk warning. OCR tests reported a FastAPI/Starlette test-client deprecation warning. Docker configuration parsing succeeded, but the local Docker daemon was unavailable, so no Docker image build/start is claimed.

## Not executed or verified as production deployments

- No remote GitHub Actions run, PR approval enforcement test or merge was performed from this session.
- No Vercel or Render project was created/modified/deployed, and no GHCR image was published.
- No production environment variables, DNS records or provider domain verification were changed.
- No staging/production migration, backup, restore or database rollback was executed.
- No live production or preview smoke test, authenticated browser test or new real-model OCR inference was executed.

Provider credentials/connections were not available in this workspace. These are unexecuted external steps, not successful deployments and not failed application tests.

## First-release evidence to collect

1. Record the approved PR URL, exact merge SHA and successful `main` Actions run URL. Demonstrate that an unapproved PR or failed required check blocks merge.
2. Record the shared Supabase read-only audit/status, verified backup/restore reference, any local rehearsal and explicit approval for database changes. See [database-readiness.md](database-readiness.md).
3. Record the Render Free service/deploy ID and live SHA, approved manual migration status if applicable, `/health/live`, database-backed `/health` and the production backend smoke result. Confirm one deployment per release and no automatic database mutations.
4. Record Vercel production deployment URL/SHA, a PR preview URL, frontend smoke run and verified HTTPS/DNS for `meodesk.memeo.id.vn`. Verify the optional API domain or actual Render URL matches browser configuration.
5. Complete the authenticated flows in the deployment guide, including approved shared-data test accounts and AI drafts with OCR disabled. Confirm no backend secrets were placed in preview/browser variables.
6. Record a rollback rehearsal locally with the last good application revisions and compatible database state. Do not destroy shared data to prove rollback.
7. If OCR is later enabled, separately record its image digest, host, readiness and real extraction evidence before changing the production backend flag.

## PR #50 follow-up

The hosted [CI run for the inspected commit](https://github.com/htham-eituc/Wecamp-Meomeo-Tutor-Assistant/actions/runs/53017201558) was inspected after the initial verification above. OCR, dependency installation, lint and Prisma generation passed. Three calendar component tests failed; the production build step was skipped, and the backend deployment job was correctly skipped on a PR.

The calendar fixture froze Vietnam midnight on Monday, 2090-01-02, which is still Sunday in the UTC runner. Calendar initialization therefore selected the previous week. The same three failures were reproduced locally with `TZ=UTC`. The fixture now sets the intended local date at midday. All ten tests in that file pass under both UTC and Asia/Ho_Chi_Minh.

The full UTC run also exposed a tuition test's asynchronous reload assertion; it now waits for the refresh effect. After both test-only fixes, all 387 component tests across 45 files pass under UTC on Node 26.15.1, and targeted lint passes. These local fixes have not been pushed or validated by a new hosted run from this session. They do not change application behavior or database state.

The later [shared database readiness audit](database-readiness.md) supersedes the initial record's lack of live schema inspection. It performed only read-only database operations; no migration or restore was applied.

## Render Free / Vercel Hobby adaptation

Verified on 2027-01-01 after the documentation refactor. The current configuration supersedes the earlier paid/pre-deploy assumptions in this record. No paid services, purchases, database changes or provider deployments were performed for this adaptation.

| Item | Result |
| --- | --- |
| Render configuration | `plan: free`; no `preDeployCommand`; no hosted `DATABASE_MIGRATION_URL`; unchanged exact-SHA Actions release controller |
| Free-plan compatibility | Official docs checked: Node web services, custom domains/TLS and WebSockets supported; Free compute is 512 MB / 0.1 CPU and can sleep; pre-deploy commands require paid compute |
| Vercel repository metadata | GitHub API confirms the existing repository is public and owned by User `htham-eituc`; repository type is compatible with Hobby |
| Vercel ownership/account restrictions | Official Git/collaboration restrictions documented; linked Vercel owner identity, plan selection and collaborator-preview authorization cannot be confirmed without dashboard access |
| Cold-start/liveness | New process-only `/health/live` responds with an unreachable fixture database; `/health` remains the database readiness endpoint |
| Smoke tooling | All eight tests pass, including simulated one-minute wake-up, stale-SHA rejection and bounded five-minute backend retry policy |
| Full tests on Node 26.15.1, UTC | 46 frontend unit tests, 389 component tests, 269 backend tests and eight deployment-tool tests passed; one opt-in real-database test skipped |
| Notification/WebSocket verification | Existing durable-outbox delivery/retry and real local socket tests pass; new tests verify 90-second connection configuration, reconnect room rejoin/history notification and auth refresh after server disconnect |
| Lint / production builds | Passed; both frontend and backend builds used fixture settings |
| Provider schema / workflow validation | Render JSON schema passes, Free-only fields checked, all workflows pass checksum-verified actionlint v1.7.12 |
| Linux startup memory sample | Built backend on isolated Node 26.15.1, 256 MiB V8 old-space cap, OCR disabled, unreachable fixture DB: **188 MiB RSS / 188 MiB observed peak**, sampled two seconds after readiness |
| Windows startup comparison | Same fixture: 120 MiB RSS / 153 MiB observed peak |

Memory samples are not a 512 MB cgroup test, realistic concurrent load test or guarantee against Render OOM. The fixture notification worker only attempted the unreachable local database; no shared Supabase connection was used. Real database pool allocations, uploads, AI generation and sustained sockets may consume more memory. The exact-SHA deployment/polling tests remain intact.

Still unexecuted: actual Hobby import/owner verification, a Render Free deployment, genuine provider idle/wake and reconnect timing, a load test inside the Free instance, manual migration execution and new hosted CI for these changes. The in-process notification worker necessarily pauses with the web process; no always-on delivery claim is made. The release owner must complete the manual configuration and demo checks in [deployment.md](deployment.md).
