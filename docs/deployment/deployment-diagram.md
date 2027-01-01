# Fully deployed architecture

This is the target deployment with OCR enabled and adequately provisioned hardware, independent of the current free-tier budget. It describes where services would run; it is not a record of services already deployed. The existing Supabase project remains shared with development. There is no separate staging environment.

## Slide version

Suggested slide title: **Deployment Architecture and Data Flow**. This is a deployment architecture diagram with data-flow arrows, rather than a formal data flow diagram (DFD): the boxes identify hosting platforms and deployed services. A formal DFD would emphasize processes, external entities and data stores instead of where they are hosted.

```mermaid
flowchart LR
    user["Tutor / Student"]
    frontend["Frontend<br/>Vercel"]
    backend["Backend API<br/>Render"]
    subgraph supabase["Supabase"]
        auth["Auth<br/>Sign-in + tutor MFA"]
        db[("PostgreSQL")]
        storage["Storage"]
    end
    ocr["OCR Service<br/>Private container"]
    gemini["Gemini API"]
    google["Google<br/>Identity provider"]
    smtp["Gmail SMTP<br/>Email delivery"]
    authenticator["Authenticator app<br/>Tutor TOTP code"]

    user <--> frontend
    frontend <-->|"API requests"| backend
    frontend <-->|"Sign-in / MFA verification"| auth
    authenticator -.->|"Tutor enters 6-digit code"| frontend
    auth <-->|"Google OAuth"| google
    auth -->|"Verification / Password reset"| smtp
    smtp -->|"Email to user's inbox"| user
    frontend <-->|"Files"| storage
    backend <-->|"Verify session + tutor MFA (aal2)"| auth
    backend <-->|"Application data"| db
    backend <-->|"Images / Files"| storage
    backend <-->|"Image / Extracted text"| ocr
    backend <-->|"Question / AI draft"| gemini
```

The frontend runs in the user's browser after Vercel serves it. The backend sends Gemini the original image plus OCR transcription when available. OCR is private and independently hosted; the slide omits release tooling, model caches and the in-process notification worker for clarity.

For Google sign-in, the browser follows redirects through Supabase Auth to Google and back. Supabase establishes the application session; the frontend sends its Supabase access token to the backend. The Google OAuth arrow summarizes this redirect and identity exchange.

For email verification and password resets, the frontend requests an email through Supabase Auth. Supabase creates the verification/reset link and sends the email through Gmail SMTP to the user's inbox. The user opens the link and returns to the frontend's verification or reset-password route. Gmail SMTP is separate from Google OAuth; SMTP credentials belong in Supabase Auth's custom SMTP settings, not the frontend or backend. This diagram describes the intended Gmail SMTP integration; live configuration and delivery have not been verified here.

MFA is optional for tutors; students do not use the application's MFA flow. Tutors enroll an authenticator app in Settings using a QR code or setup key, then enter its six-digit TOTP code in the frontend. Supabase Auth verifies the code and issues an `aal2` session. For tutors with a verified MFA factor, the backend requires verified `aal2` JWT claims before allowing protected access, including after Google sign-in. The authenticator arrow represents manual code entry; the app does not connect directly to the backend.

## Services and network connections

```mermaid
flowchart TB
    user["Tutor or student browser"]

    subgraph vercel["Vercel - public frontend hosting"]
        frontend["React / Vite static frontend<br/>https://meodesk.memeo.id.vn"]
    end

    subgraph render["Render - backend and OCR in the same region"]
        api["Public Node.js / Express backend<br/>https://meodesk-api.onrender.com<br/>Optional: https://api.meodesk.memeo.id.vn<br/>REST API + Socket.IO"]
        worker["Notification worker<br/>Runs inside the backend process"]

        subgraph private["Private network - no public OCR ingress"]
            ocr["Independent OCR container<br/>Python / FastAPI + PaddleOCR-VL<br/>Port 8001<br/>Sufficient CPU RAM or compatible GPU host"]
            cache[("Persistent model cache<br/>Downloaded pretrained weights")]
        end
    end

    subgraph supabase["Existing shared Supabase project"]
        auth["Supabase Auth<br/>Sessions and identity"]
        db[("PostgreSQL<br/>Application data + migration history<br/>Messages + notification outbox")]
        storage["Supabase Storage<br/>Private chat images<br/>Public avatars and class covers"]
    end

    gemini["Google Gemini API<br/>AI reply generation"]
    smtp["Gmail SMTP<br/>External email delivery"]
    inbox["User's email inbox"]

    user -->|"HTTPS: load frontend assets"| frontend
    user <-->|"HTTPS REST + WSS Socket.IO"| api
    user <-->|"HTTPS: sign-in and refresh"| auth
    auth -->|"Authenticated SMTP with TLS: verification / password-reset email"| smtp
    smtp -->|"Deliver email"| inbox
    inbox -.->|"User opens link to frontend"| user
    user <-->|"HTTPS: permitted uploads and signed/public image URLs"| storage
    api -->|"Verify identity/session"| auth
    api <-->|"Prisma / PostgreSQL session connection"| db
    api <-->|"Authorized private image retrieval"| storage
    api -->|"Private multipart image upload + service token"| ocr
    ocr -->|"Text, Markdown and LaTeX"| api
    ocr --- cache
    api -->|"HTTPS: original image + untrusted OCR transcription"| gemini
    gemini -->|"Structured draft for tutor review"| api
    api --- worker
    worker <-->|"Deliver pending outbox events"| db
```

- **Frontend:** Vercel serves static assets. Application API requests go from the browser directly to the backend configured by `VITE_SERVER_ORIGIN`; the frontend host is not the backend or OCR host.
- **Backend:** Render exposes the authenticated API and Socket.IO. The optional API domain is an alias for the same backend service. The notification worker shares its process and lifecycle; it is not a separate deployed worker.
- **OCR:** a separate private service, ideally alongside the backend in the same Render region. Provision enough available memory for the model; the current CPU preflight defaults to 10 GiB available RAM. GPU inference requires a compatible NVIDIA host and the GPU image. If hosted outside Render, replace the illustrated private link with explicitly configured secure connectivity.
- **Supabase:** retains database, Auth and Storage responsibilities. The backend enforces application authorization; the browser does not directly query application tables. Browser Storage access follows policies or uses authorized signed URLs.
- **Gmail SMTP:** delivers Supabase Auth's verification and password-reset emails. Supabase manages the tokens and email templates; Gmail provides delivery. No separate email service container is deployed.
- **Gemini:** receives original images as well as optional OCR output. OCR failure falls back to the original-image Gemini path. Generated replies remain drafts until the tutor reviews and sends them.

The browser never calls OCR directly. OCR receives image bytes, not Supabase credentials or signed image links. Its model cache stores weights; uploaded student images are not retained as model-cache files. First-time weight download needs outbound internet.

## Build and release flow

```mermaid
flowchart LR
    pr["Pull request to main"] --> ci["Existing GitHub Actions CI<br/>Lint + tests + production builds<br/>OCR contract tests"]
    ci --> review["Required checks + PR approval"]
    review --> main["Merge to main"]
    main --> vg["Vercel Git integration"]
    vg --> vf["Frontend production deployment"]
    pr -.-> preview["Vercel PR preview<br/>Shared Supabase, not staging"]

    main --> mainci["CI on the main commit"]
    mainci --> deploy["Existing Actions release job<br/>Render API: tested commit SHA"]
    deploy --> backend["Backend deployment"]
    backend --> smoke["Verify deployment ID + exact SHA<br/>Liveness + database readiness<br/>CORS + anonymous access boundary"]

    release["Independent manual OCR release<br/>Requires passing CI at that SHA"] --> image["Existing Publish OCR image workflow<br/>GitHub Container Registry"]
    image --> ocrdeploy["Deploy approved image digest<br/>to the private OCR service"]
    ocrdeploy --> ready["Check /ready + real extraction"]
    ready --> enable["Explicit backend OCR opt-in<br/>Matching URL and service token"]

    approval["Schema-changing release approval<br/>Verified backup + reviewed SQL"] --> operator["Authorized operator workstation<br/>Manual Prisma migration and status check"]
    operator --> shared[("Same shared Supabase database")]
    operator -.->|"Complete before schema-dependent rollout"| main
```

Vercel and Render deploy independently; both application revisions must tolerate the previous counterpart. OCR image publishing does not start a service or enable OCR. Database migration execution is manual and approval-gated; no migration is performed by the Render build/start commands or GitHub release job.

## Target configuration

| Location | Setting |
| --- | --- |
| Vercel frontend | `VITE_SERVER_ORIGIN=https://meodesk-api.onrender.com`, or the configured HTTPS API domain |
| Render backend | `CLIENT_ORIGIN=https://meodesk.memeo.id.vn` |
| Render backend | `DATABASE_URL` and Supabase credentials for the existing shared project |
| Backend, after OCR verification | `OCR_ENABLED=true`, `OCR_SERVICE_URL=http://<private-ocr-host>:8001`, matching `OCR_SERVICE_TOKEN` |
| Private OCR service | Same service token, selected CPU/GPU device, one model worker and persistent weight cache |
| Operator workstation only | `DATABASE_MIGRATION_URL` for explicitly approved manual migrations |

Service names and private addresses are assigned during provisioning. Docker Compose's local `http://ocr:8001` hostname does not automatically resolve between independently hosted services.

The current budget configuration still keeps `OCR_ENABLED=false`; adding this target diagram does not change it. See [deployment.md](deployment.md) for the active deployment procedure and [deployment-verification.md](deployment-verification.md) for execution evidence.
