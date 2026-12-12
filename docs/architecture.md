# Architecture

Existing implementation and proposed design are distinguished below.

## Product and scope

Meomeo Tutor Assistant helps tutors manage classes, students, lessons, attendance, and tuition. The README also describes a student view of schedules and balances; access control for that view still needs a team decision.

The capstone requires React, Node.js, database integration, CRUD, search, dashboard/reporting, and a local demo (briefing, page 6). Authentication and cloud deployment are optional in the briefing. The product scope below is a proposal based on the repository README, not an additional requirement from the briefing.

## Overview

The application uses a client-server architecture with one frontend, one backend, and a database. Business rules and database access belong to the backend.

```mermaid
flowchart LR
    User[User] --> FE[React frontend]
    FE -->|HTTP requests| BE[Express REST API]
    BE -->|Read and write| DB[(Supabase database)]
    DB --> BE
    BE -->|JSON responses| FE
```

Current local request flow:

```text
React client (Vite, port 5173)
  └── GET /health
        └── Vite development proxy
              └── Express server (port 4000)
                    └── Supabase database (Task 2)
```

## Client

- Location: `frontend/`
- Technology: React, TypeScript, Vite
- Responsibility: Render forms, lists, search, and dashboard; call backend APIs; display loading states and validation errors. Tuition calculations are performed by the backend.
- Development URL: `http://localhost:5173`

The client calls `/health`. During local development, Vite proxies this request to the Express server.

## Server

- Location: `backend/`
- Technology: Node.js, Express, TypeScript
- Responsibility: Provide REST APIs, validate input, apply attendance and tuition rules, calculate dashboard summaries, and own database access.
- Development URL: `http://localhost:4000`

Current endpoint:

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Confirm that the server is running |

The business endpoints in [api-contract.md](api-contract.md) are proposed and are not implemented yet. Currently Vite proxies only `/health`; add a proxy for `/api` when implementing those endpoints, or configure an explicit backend base URL.

## Proposed modules and data

Keep these as modules in the same backend application:

| Module | Responsibility | Main records |
| --- | --- | --- |
| Students | Student profiles and search | Student |
| Classes | Class information, fee rules, and enrollment | Class, Enrollment |
| Lessons | Scheduled sessions for a class | Lesson |
| Attendance | One attendance record per student per lesson | Attendance |
| Tuition and payments | Calculate charges and record received payments | Derived charges, Payment |
| Dashboard | Summarize lessons, attendance, payments, and balances | Queries over existing records |

Relationships: a student can join multiple classes through enrollment; a class has many lessons; attendance links a lesson to an enrolled student; a payment belongs to an enrollment. The detailed schema and foreign keys are TBD with the database owner.

Suggested backend organization: routes → controllers → services → database access. Services hold shared tuition calculations so the dashboard and balance views use the same rules. Create folders as needed during implementation.

## Main data flow: record attendance

1. The tutor opens a lesson; React requests enrolled students and attendance.
2. The tutor submits attendance to the backend.
3. The backend validates enrollment and saves or updates attendance, with at most one record per lesson/student pair.
4. The backend returns the saved records. React reloads the balance and dashboard when needed.
5. Balance and dashboard endpoints derive charges from the saved attendance and agreed fee rules. Recording attendance again must not create duplicate charges.

For a first version, calculate summaries on request rather than keeping separately synchronized dashboard totals.

## Local development

Use Node.js 26 and npm.

```sh
npm ci
npm run dev
```

`npm run dev` starts both the React client and Express server.

Useful commands:

```sh
npm run dev:frontend
npm run dev:backend
npm run build
npm run lint
```

## Database plan

Task 2 will connect the Express server to Supabase. The `/health` endpoint will then verify the database connection.

Supabase credentials will be stored only in `backend/.env`. They must not be committed to Git or exposed to the client.

Supabase is the existing database plan; the connection is not implemented in the current skeleton. Frontend code calls Express rather than accessing the database directly. The frontend and backend run locally; Supabase may require network access. If an offline demo is required, the team must arrange a local database setup.

## Decisions to confirm

| Decision | Draft position / open question |
| --- | --- |
| First user flow | Tutor creates a class, enrolls a student, schedules a lesson, records attendance, then reviews tuition and payment balance |
| Authentication | TBD: tutor-only demo or authenticated tutor/student views? Student-specific data requires backend authorization before those views are enabled. |
| Tuition rule | Proposed first version: charge per attended lesson; confirm absent/excused cases, discounts, and fee changes before implementation |
| Scheduling | Manual lesson creation first; recurring lessons and clash detection need separate agreement |
| Currency and timezone | Proposed: VND and Asia/Ho_Chi_Minh; confirm with the team |
| Search and reporting | Student/class name search; dashboard totals defined in the API contract |

Review these decisions with the frontend, backend, and database owners before treating the API draft as agreed.
