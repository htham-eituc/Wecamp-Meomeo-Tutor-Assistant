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

Use Node.js 26 and npm.

```sh
npm ci
npm run dev
```

`npm run dev` starts both applications:

- React client: `http://localhost:5173`
- Express server: `http://localhost:4000`

The client calls `GET /health` through the Vite development proxy. The endpoint currently confirms that the server is running; Task 2 will connect it to Supabase.

Useful commands:

```sh
npm run dev:frontend
npm run dev:backend
npm run build
npm run lint
```

See [docs/architecture.md](docs/architecture.md) for the client-server architecture and local request flow.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the pull request and review process.
