# Architecture

## Overview

The application uses a client-server architecture.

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
- Responsibility: Render the user interface and call backend APIs.
- Development URL: `http://localhost:5173`

The client calls `/health`. During local development, Vite proxies this request to the Express server.

## Server

- Location: `backend/`
- Technology: Node.js, Express, TypeScript
- Responsibility: Provide REST APIs and own database access.
- Development URL: `http://localhost:4000`

Current endpoint:

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Confirm that the server is running |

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
