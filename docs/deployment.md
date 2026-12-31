# Production deployment and recovery

## Architecture and ownership

```text
PR into main ── GitHub CI: lint + application/tooling tests + builds + OCR contracts
     │          └── one approving reviewer + required checks before merge
     └── Vercel Git integration: isolated frontend preview

main ── Vercel Git integration ── meodesk.memeo.id.vn
     └── successful CI ── Render API: exact tested SHA
                           └── migration pre-deploy ── /health ── backend smoke

Manual OCR image release ── GHCR SHA image ── separately operated private OCR service
Production backend: OCR_ENABLED=false until that service is independently verified
```

The existing `.github/workflows/ci.yml` is extended rather than replaced with a second quality pipeline. Its production job is the only automatic Render trigger. Render's native auto-deploy is deliberately **off** to avoid duplicate deployments and to let Actions wait for a deployment ID, verify its exact revision, and smoke test it. Vercel uses its native Git integration; Actions does not also deploy the frontend.

The frontend and backend deploy independently. Changes must remain compatible with the previously deployed counterpart. A green build is not evidence that DNS, credentials, production migrations or a live deployment worked.

The capstone reuses **one existing Supabase project** for development and deployment. All application writes share that data. See [the read-only database readiness audit](database-readiness.md) before creating the Blueprint; a separate staging or production Supabase project is not required. Database mutations require explicit approval.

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

1. Import the GitHub repository into one Vercel project. Use **repository root** as Root Directory, not `frontend`: shared workspaces and the root lockfile must be present.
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

## Render: backend

1. Connect the GitHub repository and create a Blueprint from root `render.yaml`. It provisions one Node web service in Singapore with a paid Starter instance. Review the plan and region before creation; a paid instance supports the pre-deploy command. Reuse an existing backend service instead of creating a duplicate: copy the Blueprint settings into it and use its actual service ID in GitHub.
2. Keep Root Directory at repository root and branch `main`. Confirm **Auto-Deploy = Off**. Actions deploys the exact SHA after both required CI jobs succeed. Do not add an additional deploy hook, native auto-deploy trigger, or a second backend deployment workflow.
3. Commands, already declared in the Blueprint:

   ```sh
   # Build (does not apply migrations)
   npm ci --include=dev && npm run build -w backend
   # Pre-deploy (failure blocks rollout)
   npm run db:deploy:production -w backend
   # Start
   npm run start -w backend
   ```

4. Supply every `sync: false` value in the Blueprint. Render supplies `PORT` and `RENDER_GIT_COMMIT`; do not hardcode a localhost bind address. The server already listens on Render's port on all interfaces. `GET /health` verifies the database and returns 503 on failure. Render checks this endpoint before routing new traffic; see [Render health checks](https://render.com/docs/health-checks). The Actions deployment script waits up to 25 minutes, then requires `/health.revision` to equal the tested commit.
5. Blueprint creation can initiate the first deployment outside Actions. Prepare/approve the database first, record that initial deployment separately, and verify later automatic deployments using a merge to `main`. The workflow trigger is not retroactive for commits pushed before it was enabled.
6. Optionally add `api.meodesk.memeo.id.vn` under the service's Custom Domains. Until then, use the actual Render HTTPS URL in Vercel and the GitHub `BACKEND_URL` variable. The custom backend domain is optional and is not automatically reserved by the Blueprint.

| Render variable | Purpose / production value |
| --- | --- |
| `NODE_VERSION` | `26`, matching CI |
| `NODE_ENV` | `production` |
| `CLIENT_ORIGIN` | `https://meodesk.memeo.id.vn` |
| `DATABASE_URL` | Production Supabase session-pooler connection for runtime Prisma queries |
| `DATABASE_MIGRATION_URL` | Dedicated direct/session-pooler connection with migration privileges; never transaction pooling |
| `SUPABASE_URL` | Production Supabase URL |
| `SUPABASE_PUBLISHABLE_KEY` | Same project's publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | Backend-only private storage credential |
| `AI_REPLY_PROVIDER` | `gemini` |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Backend-only key and a supported image/structured-output model |
| `AI_REPLY_TIMEOUT_MS` | `120000` |
| `OCR_ENABLED` | **`false`**, even if a separate OCR service exists |
| `OCR_TIMEOUT_MS` | `15000` by default; measure and adjust before enabling OCR |
| `OCR_CACHE_NAMESPACE` | `paddleocr-vl-0.9b-text-pad-v2` |

The migration URL only affects Prisma CLI operations. Runtime code continues to use `DATABASE_URL`. The production migration wrapper requires the dedicated URL and rejects the common transaction-pooler port 6543 and `pgbouncer=true`. It does not replace review of your provider's connection mode and permissions. Do not print either URL in CI logs.

The backend's current notification worker and chat event distribution are process local. Begin with **one backend instance**; multiple instances require shared coordination/pubsub work outside this pipeline.

## DNS and Supabase authentication

| Host | DNS configuration |
| --- | --- |
| `meodesk.memeo.id.vn` | Add the exact CNAME/verification records shown by the Vercel domain screen |
| `api.meodesk.memeo.id.vn` (optional) | Add the exact CNAME/verification records shown by Render |

Do this in the authoritative DNS zone for `memeo.id.vn` (or its delegated zone). Remove conflicting records for those hosts. Do not invent fixed provider IPs: use the currently assigned targets from each dashboard. Wait for provider domain verification, DNS propagation and HTTPS certificate issuance. If using a DNS proxy, begin with DNS-only records until the provider validates the domain.

In the existing shared Supabase project, set the Auth Site URL to `https://meodesk.memeo.id.vn` and allow the application's `/auth/callback`, `/email-verified` and `/reset-password` redirects on that domain. Retain the exact localhost development redirects and approve any trusted preview redirects separately. Configure Google OAuth/provider callbacks and email templates/SMTP as described in [auth-email-password.md](auth-email-password.md). Browser redirects use the frontend domain, not the optional backend domain.

## Health checks and post-deployment verification

After Render reports the deployment live, the production job automatically verifies:

- `/health`: HTTP success, `status=ok`, `database=connected`, and the exact tested SHA.
- CORS: the production frontend origin is allowed.
- `/api/me` without credentials: HTTP 401.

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
3. For a fresh production project, review the initial migration's development-project warning and all subsequent migrations before first application. For an existing database, compare the schema and `_prisma_migrations` history. Baseline only if the existing schema exactly matches the reviewed migration; do not mark migrations applied to hide drift or errors.
4. Establish working backups/PITR and rehearse recovery locally without creating another cloud project. Record the recovery point, last good backend/frontend revisions, owner and recovery window before schema-changing releases. Backups must cover the relevant Supabase Auth/Storage metadata and file objects, not just application tables. The current pre-deploy command can apply pending migrations automatically; obtain approval before enabling it, or adopt a reviewed status-only pre-deploy check that blocks pending migrations instead.

**For each schema-changing PR:**

- Include reviewed SQL, any local rehearsal results, compatibility with the old running backend, expected lock/backfill costs, backup/restore reference and recovery steps in the PR. Approval must cover changes to the shared database explicitly.
- Use expand/contract changes: add compatible structures first; deploy code using them; backfill separately; remove old structures only in a later release after the rollback window. Existing backend instances keep serving while the pre-deploy migration runs.
- Never run `prisma migrate dev`, `prisma db push`, `migrate reset`, seed/fixture scripts or destructive automatic down migrations in production. Never edit an already applied migration.
- The Render pre-deploy command runs `prisma migrate deploy` once per rollout, separately from build/start. A failed command stops the new rollout; previous application instances may remain live. Database SQL already committed is **not** undone by rollout failure. Prisma locking prevents overlapping migration runners, but does not make an unsafe SQL change safe.
- Actions serializes backend deployments and skips stale queued commits. Pause automatic deployment for high-risk maintenance, take a verified backup, execute the reviewed maintenance plan, then re-enable it. `RENDER_DEPLOY_ENABLED=false` prevents future automatic jobs but does not stop one already running; cancel/pause active releases in both Actions and Render.

**Recovery:**

1. Stop new releases and identify whether the failure is code, credentials, DNS, or schema. Save the failed SHA, deploy ID, migration name and current migration status without logging secrets.
2. For a compatible schema, use Render's **Rollback** to the last known healthy deployment and Vercel's rollback/promote operation for the frontend. Verify provider rollout completion and rerun smoke checks with the rolled-back backend's actual SHA. Reverting code does not reverse migrations. A Render rollback may disable native auto-deploys; this setup already keeps them off, and Actions remains the release controller.
3. For a migration failure, inspect actual SQL effects first. Prefer a reviewed forward repair. Use `prisma migrate resolve --rolled-back <migration>` only after any partial SQL effects have been reviewed and reversed safely; use `--applied` only when its SQL is confirmed to have completed manually. These commands change bookkeeping, not the schema itself.
4. For destructive data/schema damage, stop shared writes, rehearse the verified recovery point locally, and obtain explicit approval for recovery of the existing project during a controlled maintenance window. Reconcile Auth/Storage and subsequent writes. A shared-project restore affects both development and the deployed capstone and can lose writes after the recovery point; it is an incident decision, not an automatic CI action.
5. Record the recovery result, merge the repair/revert through protected CI, and re-enable deployment only after smoke and authenticated checks pass.

See [Render pre-deploy commands](https://render.com/docs/deploys#pre-deploy-command) and [Prisma production migration troubleshooting](https://www.prisma.io/docs/orm/prisma-migrate/workflows/patching-and-hotfixing).

## Independent OCR service release

OCR is not part of the frontend bundle or the Render backend process. The merged `services/ocr` source retains its own Dockerfiles, requirements, readiness endpoint and model cache. Backend deployment does not build, start or enable it.

1. Merge through normal required CI. OCR tests run API/configuration contracts without loading weights; they are not model-accuracy or inference benchmarks.
2. If a new OCR release is needed, run **Publish OCR image** on `main`. It requires successful application and OCR CI checks for that exact SHA, then builds and publishes `ghcr.io/<lowercase-owner>/<lowercase-repo>/ocr:sha-<full-sha>`. It does not deploy or enable OCR. Configure GHCR package access for the deployment host; use a read-only registry credential if the package is private. Deploy the digest recorded in the workflow summary for strict immutability: rebuilding the same source tag can resolve newer dependencies and overwrite that tag.
3. Deploy the image as a **separate private service**. For Render, create a private Docker/image service in the backend's region, choose hardware with enough available RAM for the model (at least 10 GiB available CPU RAM is checked; leave additional system headroom), and disable automatic image rollout. Starter backend hardware is not suitable for OCR. Set `OCR_DEVICE=cpu`, `OCR_CPU_THREADS=4`, `OCR_ALLOW_SWAP=false`, `OCR_CPU_MIN_AVAILABLE_GB=10`, `OCR_INFERENCE_TIMEOUT_SECONDS=120`, `OCR_TEXT_BOX_HEIGHT_RATIO=1.2`, and a strong `OCR_SERVICE_TOKEN`. The image listens on port 8001. Allocate persistent model caches at `/home/ocr/.paddlex` and `/home/ocr/.cache/huggingface` if the chosen host supports them. First startup needs outbound internet for weights. Use one worker; NVIDIA acceleration requires the existing GPU Dockerfile and a compatible GPU host, not this CPU image.
4. Alternatively, on a separate Linux Docker host, set `OCR_IMAGE` to the released image/digest and token in that host's OCR `.env`, then use the existing Compose stack plus the production override:

   ```sh
   cd services/ocr
   docker compose -f compose.yaml -f compose.production.yaml pull
   docker compose -f compose.yaml -f compose.production.yaml up -d --no-build
   ```

   This publishes no host port and requires private network access from the backend. The Compose network name is local to that Docker host: a Render backend cannot automatically resolve a different host's `ocr` service. Use Render's private service address for Render-to-Render traffic, or explicitly provision a secure private routed connection to an external host. Never point production at a laptop's localhost or expose raw port 8001 publicly.
5. From an authorized host on the same private network, verify `GET /ready` returns 200 with the actual model/device and run a real token-authenticated multipart extraction using a non-student test PNG. `/health` alone is insufficient. Measure startup, CPU/GPU memory and warm extraction time; model-image build success is not inference success.
6. Only after independent verification, set the backend's `OCR_SERVICE_URL` to the private endpoint, set its matching `OCR_SERVICE_TOKEN`, choose `OCR_TIMEOUT_MS` within 100–60000 leaving Gemini time in the overall deadline, and explicitly opt in with `OCR_ENABLED=true`. Restart/redeploy the backend. Keep it **false** for the initial website deployment. OCR failure/timeout falls back to Gemini with the original image.
7. To recover, first set `OCR_ENABLED=false` and redeploy the backend; then roll the independent OCR service back to its previous verified image/digest. Bump `OCR_CACHE_NAMESPACE` when changing model/crop/normalization settings before re-enabling it. Never put Supabase or Gemini credentials in OCR.

## Verification record

See [deployment-verification.md](deployment-verification.md) for commands actually executed, results and remaining external setup. Complete the first-release checklist there with provider run/deploy IDs and the deployed SHA; do not describe configuration as a successful production rollout.
