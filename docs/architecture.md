# Architecture

## Overview

The application uses a client-server architecture. The client never connects to Supabase with a secret key.

```text
React client (Vite, port 5173)
  -> GET /health
       -> Vite development proxy
            -> Express server (port 4000)
                 -> Prisma Client and PostgreSQL driver
                      -> Supabase PostgreSQL
```

## Client

- Location: `frontend/`
- Technology: React, TypeScript, Vite
- Responsibility: Render the user interface and call backend APIs.
- Development URL: `http://localhost:5173`

The client calls `/health`. During local development, Vite proxies this request to the server origin in `frontend/.env`.

## Server

- Location: `backend/`
- Technology: Node.js, Express, TypeScript
- Development URL: `http://localhost:4000`
- Responsibility: Provide REST APIs and own access to Supabase PostgreSQL.

The server code is organized by responsibility:

```text
backend/src/
  config/       # environment validation and Prisma client
  controllers/  # request and response handling
  routes/       # API route definitions
  services/     # database and business operations
```

Current endpoint:

| Method | Path | Success response | Purpose |
| --- | --- | --- | --- |
| GET | `/health` | `200 { status: "ok", database: "connected" }` | Verify Express can query Supabase PostgreSQL through Prisma. |

When Supabase is unavailable, the endpoint returns `503` with `database: "unavailable"`.

## Environment configuration

Copy the example files before running the application:

```sh
Copy-Item frontend/.env.example frontend/.env
Copy-Item backend/.env.example backend/.env
```

`backend/.env` requires `DATABASE_URL`, a Supabase PostgreSQL Session pooler connection string. It is ignored by Git because it contains the database password. It must never be added to `frontend/.env` or committed.

## Database migration

`backend/prisma/schema.prisma` is the source of truth for application tables and relations. Prisma Client is generated into `backend/src/generated/prisma/` and is ignored by Git.

When the team agrees on a model, add it to `schema.prisma`, then run:

```sh
npm run db:migrate -w backend
```

This applies the migration to the configured development database and creates a committed file in `backend/prisma/migrations/`. Use `npm run db:deploy -w backend` in a deployment environment to apply already-committed migrations. Do not create application tables manually in the Supabase dashboard.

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
npm run prisma:generate -w backend
npm run db:migrate -w backend
```
