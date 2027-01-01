# Zero-cost capstone deployment and recovery

## Architecture and ownership

```text
PR into main ── GitHub CI: lint + application/tooling tests + builds + OCR contracts
     │          └── one approving reviewer + required checks before merge
     └── Vercel Hobby Git integration: frontend preview, shared Supabase

main ── Vercel Git integration ── meodesk.memeo.id.vn
     └── successful CI ── Render API: exact tested SHA
                           └── Free instance ── /health/live ── database/SHA smoke

Manual OCR image release ── GHCR SHA image ── separately operated private OCR service
Capstone backend: OCR_ENABLED=false; no hosted OCR service in this plan
```

The existing `.github/workflows/ci.yml` is extended rather than replaced with a second quality pipeline. Its production job is the only automatic Render trigger. Render's native auto-deploy is deliberately **off** to avoid duplicate deployments and to let Actions wait for a deployment ID, verify its exact revision, and smoke test it. Vercel uses its native Git integration; Actions does not also deploy the frontend.

The frontend and backend deploy independently. Changes must remain compatible with the previously deployed counterpart. A green build is not evidence that DNS, credentials, production migrations or a live deployment worked.

The capstone reuses **one existing Supabase project** for development and deployment. All application writes share that data. See [the read-only database readiness audit](database-readiness.md) before creating the Blueprint; a separate staging or production Supabase project is not required. Database mutations require explicit approval.

Use **Vercel Hobby** for the frontend and **Render Free** for the single backend instance. Do not select paid compute, a Pro trial, an extra database, a persistent disk or a hosted OCR service. This targets zero additional hosting spend within included quotas, not unlimited free capacity: retain the existing Supabase project's current plan and check its usage. Domain renewal, SMTP, optional Gemini API usage and existing subscriptions are separate; no paid AI quota or billing upgrade is authorized by this configuration. If a free quota is exhausted, accept the provider's pause/failure instead of upgrading automatically.

## GitHub: required manual setup

1. Enable GitHub Actions for the repository and allow the checkout, setup-node and setup-python actions used in the workflow. CI uses Node from `.nvmrc` (26) and Python 3.12. No production secrets are needed on PRs, including forks.
2. After the first PR CI run registers check names, create or update a rule for `main` under **Settings → Rules → Rulesets** or **Branches → Branch protection**. Require a pull request, at least **one approval**, dismissal of stale approvals after new commits, resolution of review conversations, and an up-to-date branch. Require both checks from GitHub Actions:
   - `Lint, test and build`
   - `OCR contract tests`
3. Block force pushes and deletion. Apply the rules to administrators and avoid bypass permissions for routine merges. Replace the old `Install dependencies and lint` check requirement if one exists; that check name is no longer emitted. Do not require the production deployment job: it deliberately does not run on PRs. These rules are account settings, not enforced merely by committing YAML. Existing rules should be edited instead of duplicated. See [GitHub branch protection](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches).
4. Create the **production** Actions environment. Restrict deployment branches to `main`. Leave environment approval reviewers unset for automatic deployment; enabling them deliberately adds a manual deployment gate beyond PR approval.
5. Create `RENDER_DEPLOY_ENABLED` as a **repository variable**: the job-level condition runs before the production environment is available. Set the other deployment secrets/variables in the production environment or at repository level. Enable deployment only after Render, its database, and the baseline migration history have been prepared.

| Kind | Name | Value |
| --- | --- | --- |
| Secret | `RENDER_API_KEY` | Render API key allowed to deploy/read the backend service; never expose to frontend |
| Variable | `RENDER_SERVICE_ID` | Actual backend service ID, `srv-...` |
| Variable | `BACKEND_URL` | `https://api.meodesk.memeo.id.vn`, or the actual `https://….onrender.com` origin |
| Repository variable | `RENDER_DEPLOY_ENABLED` | `true` after setup; absent/false skips deployment while retaining CI |
| Repository secret, optional | `VERCEL_AUTOMATION_BYPASS_SECRET` | Vercel protection bypass for protected preview smoke tests only |

The Vercel bypass secret must be repository scoped because its smoke workflow does not use the production environment. PR code is never checked out with this secret: deployment events run the smoke script from trusted `main`, and the script restricts target hosts. Keep `.github/workflows/frontend-smoke.yml` on the default branch, enable deployment-status events in the Vercel Git integration, and confirm the integration's deployment creator is `vercel[bot]`. If events are not emitted, run **Frontend deployment smoke → Run workflow** with the exact deployment URL. A deployment event does not trigger another application build.

Merge queues are not configured by this change. If you later enable them, add the `merge_group` trigger before making these checks required for the queue.

## Vercel: frontend and previews

1. Import the GitHub repository into one **Hobby** Vercel project. Use **repository root** as Root Directory, not `frontend`: shared workspaces and the root lockfile must be present. Do not enroll in a Pro trial for this capstone.
2. Use the root `vercel.json`: Vite framework, `npm ci`, `npm run build -w frontend`, output `frontend/dist`. Select **Node 26.x**. See [Vercel Node versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions) and [build configuration](https://vercel.com/docs/builds/configure-a-build).
3. Set Production Branch to `main`. Enable automatic Git deployments and PR previews. No Vercel token or deploy hook is needed in CI. Vercel previews can build before CI finishes; production changes reach `main` through protected PRs. Vercel production is not gated on the subsequent push-to-main CI job; Render is.
4. Add `meodesk.memeo.id.vn` under **Settings → Domains**. `vercel.json` also declares the production alias, but it cannot prove domain ownership or create DNS records. The SPA rewrite lets direct visits to `/sign-in`, `/auth/callback` and tutor/student routes serve `index.html`; assets remain normal files. See [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite).
5. Add the environment values below, separately for Production and Preview. Redeploy after changing any `VITE_` value: these are compiled into browser assets.

| Variable | Production | Preview |
| --- | --- | --- |
| `VITE_SERVER_ORIGIN` | Backend HTTPS origin, without trailing slash | Same backend, subject to its CORS policy |
| `VITE_SUPABASE_URL` | Existing shared Supabase project URL | Same shared project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Shared project's browser publishable key | Same browser publishable key |

Never set database URLs, Supabase service-role keys, Gemini keys, OCR tokens or SMTP passwords as `VITE_` variables. A publishable key is intended for browsers; the service-role key is not.

**Preview URLs do not isolate data.** Previews deploy automatically, but their API calls are not automatically authorized by the deployed backend's CORS policy. This application currently allows one `CLIENT_ORIGIN` for REST and Socket.IO, so previews provide shell-only smoke checks by default. Full API access from trusted previews requires a separately reviewed exact-origin allowlist in both transports. Do not use `*`, allow every `*.vercel.app`, or give untrusted PRs access to shared accounts. Use designated test accounts; any authorized preview writes affect the same database. Preview shell smoke success alone does not establish that login/API flows work.

### Hobby repository and author restrictions

GitHub's public repository metadata was checked on 2027-01-01: `htham-eituc/Wecamp-Meomeo-Tutor-Assistant` is **public**, owned by a **User** account, not an Organization. It passes the repository-type restriction. Hobby cannot import private organization repositories. The same repository and native Git integration are reused; no mirror or extra frontend deployment workflow is needed. [Vercel Git restrictions](https://vercel.com/docs/git#using-hobby-teams).

The Vercel dashboard identity was not accessible. Connect the actual deployment owner's GitHub account in Vercel Login Connections and verify commit attribution. Vercel documents Hobby commit-author ownership checks and private-repository collaboration restrictions; an allowed repo type alone does not prove every collaborator's commit or preview will deploy. Verify a real owner-authored release and a collaborator PR preview. Do not spoof authorship or buy seats to clear a blocked check. [Vercel collaboration troubleshooting](https://vercel.com/docs/deployments/troubleshoot-project-collaboration).

Keep this a non-commercial capstone demonstration within Hobby's included limits. Provider allowance and identity checks are account settings that `vercel.json` cannot configure. [Hobby plan](https://vercel.com/docs/plans/hobby), [Vercel usage terms](https://vercel.com/legal/terms).

## Render: backend

1. Connect the GitHub repository and create a Blueprint from root `render.yaml`. It specifies **one Free Node web service** in Singapore, without disks, datastores, workers or preview services. Confirm the instance is **Free**, not Starter, before creating it. Reuse an existing backend service instead of creating a duplicate: copy the Blueprint settings into it and use its actual service ID in GitHub.
2. Keep Root Directory at repository root and branch `main`. Confirm **Auto-Deploy = Off**. Actions deploys the exact SHA after both required CI jobs succeed. Do not add an additional deploy hook, native auto-deploy trigger, or a second backend deployment workflow.
3. Commands, already declared in the Blueprint:

   ```sh
   # Build (does not apply migrations)
   npm ci --include=dev && npm run build -w backend
   # Start
   node --max-old-space-size=256 backend/dist/server.js
   ```

   There is **no pre-deploy command**: Render does not provide that feature on Free web services. Build and start do not run migrations. Do not move migration execution into either command as a substitute. Run approved schema changes manually from a trusted workstation, as described below. [Render deployment lifecycle](https://render.com/docs/deploys#pre-deploy-command).

4. Supply every `sync: false` value in the Blueprint. Render supplies `PORT` and `RENDER_GIT_COMMIT`; do not hardcode a localhost bind address. The server already listens on Render's port on all interfaces. Render uses **`/health/live`** for fast process liveness; it does not wait on Supabase. Render's probe must complete within five seconds, so its timeout cannot be increased through this Blueprint. The Actions script waits up to 25 minutes for the exact deploy ID/SHA, then checks database readiness through `/health` with cold-start retries. A liveness-only green service does not prove database readiness. [Render health checks](https://render.com/docs/health-checks).
5. Blueprint creation can initiate the first deployment outside Actions. Prepare/approve the database first, record that initial deployment separately, and verify later automatic deployments using a merge to `main`. The workflow trigger is not retroactive for commits pushed before it was enabled.
6. Optionally add `api.meodesk.memeo.id.vn` under the service's Custom Domains. Until then, use the actual Render HTTPS URL in Vercel and the GitHub `BACKEND_URL` variable. The custom backend domain is optional and is not automatically reserved by the Blueprint.

| Render variable | Purpose / production value |
| --- | --- |
| `NODE_VERSION` | `26`, matching CI |
| `NODE_ENV` | `production` |
| `CLIENT_ORIGIN` | `https://meodesk.memeo.id.vn` |
| `DATABASE_URL` | Existing shared Supabase session-pooler connection for runtime Prisma queries |
| `SUPABASE_URL` | Production Supabase URL |
| `SUPABASE_PUBLISHABLE_KEY` | Same project's publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | Backend-only private storage credential |
| `AI_REPLY_PROVIDER` | `gemini` |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Backend-only key and a supported image/structured-output model |
| `AI_REPLY_TIMEOUT_MS` | `120000` |
| `OCR_ENABLED` | **`false`**, even if a separate OCR service exists |
| `OCR_TIMEOUT_MS` | `15000` by default; measure and adjust before enabling OCR |
| `OCR_CACHE_NAMESPACE` | `paddleocr-vl-0.9b-text-pad-v2` |

`DATABASE_MIGRATION_URL` is **not a Render or GitHub secret in this plan**. Keep it only in the authorized operator's environment for approved manual Prisma commands. It points to the same existing Supabase project, using a direct/session connection; the wrapper rejects port 6543 and `pgbouncer=true`. Runtime code uses `DATABASE_URL`. Do not print either URL in logs. SSH/one-off management commands are not assumed to be available on Free.

The backend's current notification worker and chat event distribution are process local. Begin with **one backend instance**; multiple instances require shared coordination/pubsub work outside this pipeline.

### Free instance limits, memory and background work

Render Free sleeps after 15 minutes without inbound traffic and can take about a minute to wake on HTTP or a new WebSocket connection. The filesystem is ephemeral. The workspace receives 750 free instance hours monthly, shared across its Free services. Quota exhaustion can suspend services/builds; bandwidth or build usage can be billed when a payment method is present. Check the dashboard's included usage and spending controls; do not purchase additional capacity. Custom domains/TLS and WebSockets are supported. Do not add scheduled keep-alive pings to defeat idle behavior. [Render Free limits](https://render.com/docs/free).

The instance has **512 MB RAM and 0.1 CPU**. The start command limits V8 old-space heap to 256 MiB at runtime only, leaving room for native allocations, buffers, Socket.IO and the PostgreSQL driver. This is not a total-process memory limit or proof of load capacity. Build commands retain their normal heap settings. OCR's default 10 GiB available-CPU-memory check makes that model unsuitable for this instance; `OCR_ENABLED=false` stays in the Blueprint. [Render compute specifications](https://render.com/docs/compute-plans).

Use low-volume capstone traffic and measure actual Render memory during image uploads, AI drafts and concurrent chat. Existing attachment/request limits and the eight-generation concurrency cap do not guarantee 512 MB headroom. A cold-start/idle memory sample is recorded in the verification document when measured; realistic load and provider OOM behavior remain separate checks. If capacity is exceeded, reduce demo traffic/features or accept the limitation; do not auto-upgrade.

`startNotificationWorker()` runs immediately at server start and polls every five seconds while that process is awake. Its SQL outbox lives in Supabase; transactional delivery is deduplicated and failed deliveries are scheduled for retry. During sleep, crashes or redeploys the timer does not run, so notifications are delayed until the next wake/start. This is not an always-on background worker or timely delivery guarantee. No paid worker, cron service or external scheduler is added. Pending records must remain in the shared outbox, not be seeded or cleared for a demo.

### WebSocket cold starts and reconnection

REST and Socket.IO use the same Render HTTP server; the browser uses HTTPS/WSS. Connections can drop on service sleep/restart/deploy, so a connection is not durable state. The client now allows 90 seconds per connection attempt and enables network reconnection with 1-second initial / 10-second maximum retry delay. On each connection it reacquires the session through the auth callback, rejoins active rooms and notifies subscribers to catch up persisted history. Server-initiated auth disconnects use the existing session-refresh path. [Render WebSockets](https://render.com/docs/websocket), [Socket.IO client retry options](https://socket.io/docs/v4/client-options/).

Disconnected sends use the existing authenticated HTTP fallback; connected sends retain a ten-second acknowledgement timeout and stable request IDs for safe explicit retry. Requests may still fail during wake-up; preserve drafts and retry with the same ID. Initial browser API requests do not gain the CI smoke runner's five-minute retry loop, and mutations are not blindly replayed. Active inbound socket messages may keep the process warm; idle sockets and timers are not an uptime guarantee. Verify actual sleep/wake and auth-expiry recovery before a demo; local mock/transport tests cannot prove Render behavior.

## DNS and Supabase authentication

| Host | DNS configuration |
| --- | --- |
| `meodesk.memeo.id.vn` | Add the exact CNAME/verification records shown by the Vercel domain screen |
| `api.meodesk.memeo.id.vn` (optional) | Add the exact CNAME/verification records shown by Render |

Do this in the authoritative DNS zone for `memeo.id.vn` (or its delegated zone). Remove conflicting records for those hosts. Do not invent fixed provider IPs: use the currently assigned targets from each dashboard. Wait for provider domain verification, DNS propagation and HTTPS certificate issuance. If using a DNS proxy, begin with DNS-only records until the provider validates the domain.

In the existing shared Supabase project, set the Auth Site URL to `https://meodesk.memeo.id.vn` and allow the application's `/auth/callback`, `/email-verified` and `/reset-password` redirects on that domain. Retain the exact localhost development redirects and approve any trusted preview redirects separately. Configure Google OAuth/provider callbacks and existing email/SMTP settings as described in [supabase-auth.md](../feature/supabase-auth.md). Browser redirects use the frontend domain, not the optional backend domain.

## Health checks and post-deployment verification

After Render reports the deployment live, the production job automatically verifies:

- `/health`: HTTP success, `status=ok`, `database=connected`, and the exact tested SHA.
- CORS: the production frontend origin is allowed.
- `/api/me` without credentials: HTTP 401.

The backend readiness request has a **90-second** per-request timeout. The smoke runner retries startup responses, temporary failures and stale revisions every ten seconds within a **five-minute total deadline**, which includes request time. It still fails if the database, CORS, authentication boundary or exact SHA is wrong. The production job has a 40-minute ceiling covering the existing 25-minute deployment poll plus smoke and runner setup. Frontend checks keep a ten-second request timeout and one-minute total retry budget. These checks run only on deployments/manual requests, not as a periodic keep-alive service.

After a successful Vercel deployment event, the frontend smoke workflow checks `/`, the `/sign-in` deep link, and the emitted JavaScript asset. Protected previews require the optional automation bypass secret; a protection page is a failure, not an application success.

You can run the same read-only smoke scripts from the repository root with the relevant environment variables exported:

```sh
BACKEND_URL=https://api.meodesk.memeo.id.vn \
FRONTEND_URL=https://meodesk.memeo.id.vn \
EXPECTED_COMMIT=<full-deployed-sha> node scripts/smoke.mjs backend

FRONTEND_URL=https://meodesk.memeo.id.vn node scripts/smoke.mjs frontend
```

For the first production rollout, also manually verify sign-in/out, OAuth/password recovery, a tutor and student read-only page, private image access, Socket.IO reconnection, and an AI draft with OCR disabled. Use designated test accounts. Do not run fixture-writing database scripts against production as a deployment smoke test. The HTTP checks do not establish the correctness of all authenticated flows or third-party providers.

If a smoke test fails, Actions reports failure but does **not** automatically roll back a database or application. Inspect the deployed revision and provider logs, and follow the recovery procedure below. A workflow timeout or cancellation does not cancel a Render rollout already accepted by the API.

## Safe migrations and rollback

**Before enabling the production deployment variable:**

1. Treat the existing shared Supabase project as live for both development and deployment. Begin with the read-only history/status/catalog checks in [database-readiness.md](database-readiness.md). Never reset, seed, baseline or apply migrations without explicit approval.
2. Review every pending SQL file. Where a rehearsal is needed, restore an approved backup into a disposable local Supabase environment; the migrations reference `auth.users`, `storage.buckets`, Supabase roles and extensions, so empty vanilla PostgreSQL is insufficient. Do not rehearse by writing to the shared project. CI's mocked/in-memory tests and Prisma client generation do not apply migrations or prove database compatibility.
3. Preserve the existing schema and `_prisma_migrations` history. The recorded audit required no baseline or migration; rerun read-only status for the intended release. Do not mark migrations applied to hide drift or errors, and do not create another project for this deployment.
4. Establish a usable backup/recovery point and rehearse recovery locally without creating another cloud project. Do not assume paid PITR is available or enable it without approval. Record the recovery point, last good backend/frontend revisions, owner and recovery window before schema-changing releases. Backups must cover the relevant Supabase Auth/Storage metadata and file objects, not just application tables. No migration command runs automatically in this Free configuration.

### Manual Prisma procedure before schema-changing releases

1. Pause automatic backend releases with the **repository** variable `RENDER_DEPLOY_ENABLED=false`, do not merge the schema-dependent PR yet, and coordinate all developers sharing the database. This does not cancel an already running Actions job or Render deployment: stop/finish those first. Vercel will still deploy changes merged into `main`.
2. Review the exact migration files at the approved release commit, their checksums, locks/backfills and compatibility with the currently running backend and development clients. Get explicit approval for the named changes. Take/verify the backup described in [database-readiness.md](database-readiness.md), including files and migration history. Rehearse in disposable local Supabase if needed; there is no second cloud environment.
3. From a trusted workstation or reviewed local checkout of that exact release commit, install the committed dependencies with `npm ci --include=dev`. Load `DATABASE_MIGRATION_URL` for the **existing project** from your secret manager, using a direct/session-pooler endpoint; do not put it in the repository, GitHub Actions or Render. Export `NODE_ENV=production` for the guarded wrapper. The wrapper reads process environment variables; loading only a local `.env` file is insufficient for its guard.
4. Check status first. Only after approval, apply the reviewed pending migrations and check status again:

   ```sh
   # Read-only; pending migrations cause a nonzero exit status.
   npm run db:status -w backend
   # MUTATES THE SHARED DATABASE. Run only after explicit approval and backup.
   npm run db:deploy:production -w backend
   # Read-only verification after approved execution.
   npm run db:status -w backend
   ```

   Do not run the deploy command simply to clear a status failure. If no migrations are pending, record that result and skip application. Never use `migrate dev`, reset, seed or baseline to prepare the shared project.
5. Record the operator, approval, commit SHA, migration result/status and recovery point in the PR/release record without secrets. Unset the migration URL after the operation. If migration execution fails, keep deployment disabled, inspect effects read-only, and obtain approval for a forward repair; do not automatically resolve history or reverse SQL.
6. After the approved migration state is confirmed, merge/release the compatible application through the existing required checks, re-enable backend deployment, and verify the exact deployed SHA with the normal smoke job. Re-enabling the variable is not retroactive: a skipped release needs a new reviewed main commit or a rerun of that exact successful main workflow; the stale-commit guard still applies. Recheck status at that main revision if its migration files differ from those reviewed.

The earlier audit found all 17 migrations already applied at its recorded SHA. That is historical evidence, not permission to migrate or proof that a later release has no pending files. `SELECT 1` health checks do not validate migration status; the operator gate above is required for schema changes.

**For each schema-changing PR:**

- Include reviewed SQL, any local rehearsal results, compatibility with the old running backend, expected lock/backfill costs, backup/restore reference and recovery steps in the PR. Approval must cover changes to the shared database explicitly.
- Use expand/contract changes: add compatible structures first; deploy code using them; backfill separately; remove old structures only in a later release after the rollback window. The existing backend and development clients may still be running during the approved manual migration.
- Never run `prisma migrate dev`, `prisma db push`, `migrate reset`, seed/fixture scripts or destructive automatic down migrations in production. Never edit an already applied migration.
- There is no Render pre-deploy command or migration hook in build/start. Manual `prisma migrate deploy` uses Prisma locking, which does not make unsafe SQL safe. Database SQL already committed is **not** undone by an application rollout failure or rollback.
- Actions serializes backend deployments and skips stale queued commits. Pause automatic deployment for high-risk maintenance, take a verified backup, execute the reviewed maintenance plan, then re-enable it. `RENDER_DEPLOY_ENABLED=false` prevents future automatic jobs but does not stop one already running; cancel/pause active releases in both Actions and Render.

**Recovery:**

1. Stop new releases and identify whether the failure is code, credentials, DNS, or schema. Save the failed SHA, deploy ID, migration name and current migration status without logging secrets.
2. For a compatible schema, use Render's **Rollback** to the last known healthy deployment and Vercel's rollback/promote operation for the frontend. Verify provider rollout completion and rerun smoke checks with the rolled-back backend's actual SHA. Reverting code does not reverse migrations. A Render rollback may disable native auto-deploys; this setup already keeps them off, and Actions remains the release controller.
3. For a migration failure, inspect actual SQL effects first. Prefer a reviewed forward repair. Use `prisma migrate resolve --rolled-back <migration>` only after any partial SQL effects have been reviewed and reversed safely; use `--applied` only when its SQL is confirmed to have completed manually. These commands change bookkeeping, not the schema itself.
4. For destructive data/schema damage, stop shared writes, rehearse the verified recovery point locally, and obtain explicit approval for recovery of the existing project during a controlled maintenance window. Reconcile Auth/Storage and subsequent writes. A shared-project restore affects both development and the deployed capstone and can lose writes after the recovery point; it is an incident decision, not an automatic CI action.
5. Record the recovery result, merge the repair/revert through protected CI, and re-enable deployment only after smoke and authenticated checks pass.

See [Render pre-deploy commands](https://render.com/docs/deploys#pre-deploy-command) and [Prisma production migration troubleshooting](https://www.prisma.io/docs/orm/prisma-migrate/workflows/patching-and-hotfixing).

## OCR stays independent and disabled

Keep **`OCR_ENABLED=false`** for this zero-cost deployment. Do not create a private Render OCR service, expose a laptop endpoint, or add OCR credentials to the Free backend. Its memory budget cannot accommodate PaddleOCR-VL. Gemini continues to receive the original images through the existing optional AI path; its own quota/billing must be checked separately.

The existing Python source, Dockerfiles, Compose variants, contract CI and manual **Publish OCR image** workflow are retained. They do not start or enable OCR during a website deployment. Leave image publishing unused unless an independent release is needed; no new OCR workflow is added. Model experiments can use already available local hardware according to the [OCR service README](../../services/ocr/README.md). Any future hosted OCR plan or change to this capstone's disabled flag requires a separate decision; it is not part of the free hosting setup.

## Verification record

See [deployment-verification.md](deployment-verification.md) for commands actually executed, results and remaining external setup. Complete the first-release checklist there with provider run/deploy IDs and the deployed SHA; do not describe configuration as a successful production rollout.
