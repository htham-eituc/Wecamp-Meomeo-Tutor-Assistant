# Wecamp Meomeo Tutor Assistant

A web app where tutors manage classes, students, lessons, attendance, and tuition in one place, while students see their own schedule and balance.

## What it does

- Create classes and enroll students once, with fee rules for each class.
- Schedule recurring lessons and spot clashes.
- Record attendance in one tap after each session.
- Calculate tuition automatically from attendance and fee rules.
- Track each student's payment status and outstanding balance.
- View upcoming lessons, attendance rates, revenue, and unpaid tuition on a dashboard.
- Search and filter students, classes, and payments.

Recording attendance once updates tuition, balances, and the dashboard. This reduces month-end work from an evening of counting to reviewing calculated bills.

## Development setup

Use Node.js 26 and npm. Confirm the version before installing packages:

```powershell
node --version
```

For a first-time setup on Windows PowerShell:

```powershell
npm.cmd ci
Copy-Item frontend/.env.example frontend/.env
Copy-Item backend/.env.example backend/.env
npm.cmd run prisma:generate -w backend
npm.cmd run build
npm.cmd run dev
```

If PowerShell permits `npm`, `npm` and `npm.cmd` are equivalent. This repository uses `npm.cmd` in the examples because some Windows PowerShell setups block the `npm.ps1` script.

`npm run dev` starts both applications:

- React client: `http://localhost:5173`
- Express server: `http://localhost:4000`

Set `DATABASE_URL` in `backend/.env` to the Session pooler connection string from the shared Supabase project. Do not commit this file or expose its password.

The client calls `GET /health` at `VITE_SERVER_ORIGIN`. The endpoint verifies that Express can connect to Supabase PostgreSQL through Prisma, both locally and when the frontend and backend are hosted separately.

Application tables will be defined in `backend/prisma/schema.prisma`. Once the team agrees on a table design, create and apply a migration with `npm run db:migrate -w backend`. Commit the generated `backend/prisma/migrations/` files; do not create application tables manually in the Supabase dashboard.

Useful commands:

```sh
npm run dev:frontend
npm run dev:backend
npm run build
npm run lint
npm run prisma:generate -w backend
npm run db:migrate -w backend
```

See [docs/architecture.md](docs/architecture.md) for the client-server architecture and local request flow.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the pull request and review process.

## Production deployment

See [docs/deployment.md](docs/deployment.md) for GitHub CI and branch protection, Vercel previews and `meodesk.memeo.id.vn`, Render deployment after CI, environment variables, smoke checks, migrations, rollback and independent OCR releases. The guide records which checks have actually run; configuration files do not mean a production deployment has succeeded.
