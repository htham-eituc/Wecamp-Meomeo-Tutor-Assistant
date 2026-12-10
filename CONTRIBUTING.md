# Contributing

## Naming conventions

- Use `kebab-case` for file names.
- Use `camelCase` for variables and functions.
- Use `PascalCase` for types and classes.
- Use `UPPER_SNAKE_CASE` for shared constants that do not change.

## Commit conventions

Use a short Conventional Commit message: `<type>: <summary>`. Common types are `feat`, `fix`, `docs`, `refactor`, and `chore`.

Examples: `feat: record lesson attendance`, `fix: calculate tuition correctly`, `docs: explain review process`.

## Code review process

1. Create a branch from `main` for your change.
2. Run `npm ci` to install dependencies and `npm run lint` to check the code. CI runs both on pull requests.
3. Open a pull request into `main`. Summarize the change and explain how it was checked.
4. Address reviewer feedback and wait for at least one approval and passing CI before merging.

Do not push changes directly to `main`.