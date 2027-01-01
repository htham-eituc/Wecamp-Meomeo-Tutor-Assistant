# Contributing

## Naming conventions

- Use `kebab-case` for file names.
- Use `camelCase` for variables and functions.
- Use `PascalCase` for types and classes.
- Use `UPPER_SNAKE_CASE` for shared constants that do not change.

## Branch conventions

Use `<type>/<jira-task-id>-<short-use-case>` when the change has a Jira task, and `<type>/<short-use-case>` when it does not. Use lowercase `kebab-case` for the use case. Common types are `feat`, `fix`, `docs`, `refactor`, and `chore`.

Examples: `feat/123-track-lesson-attendance`, `fix/456-correct-tuition-total`, `docs/update-review-process`.

## Commit conventions

Use a short Conventional Commit message: `<type>: <summary>`. Common types are `feat`, `fix`, `docs`, `refactor`, and `chore`.

Examples: `feat: record lesson attendance`, `fix: calculate tuition correctly`, `docs: explain review process`.

## Code review process

1. Create a branch from `main` for your change.
2. Run `npm ci`, `npm run prisma:generate -w backend`, `npm run lint`, `npm test`, and `npm run build`. CI runs these on pull requests and pushes to `main`, alongside the OCR contract tests.
3. Open a pull request into `main`. Summarize the change and explain how it was checked.
4. Address reviewer feedback and wait for at least one approval and passing CI before merging.

Do not push changes directly to `main`.

Maintainers must enforce the approval and required-check rules in GitHub; workflow files alone cannot protect a branch. See [the deployment guide](docs/deployment/deployment.md) for the exact checks, free hosting setup, domains, approved manual migrations and rollback procedures.
