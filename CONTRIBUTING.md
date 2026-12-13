# Contributing to MeowMovies

Thank you for your interest in contributing to MeowMovies!

## Development Setup

1. Fork the repository and clone your fork:
   ```bash
   git clone https://github.com/<your-username>/meow-movies.git
   cd meow-movies
   ```
2. Install dependencies with Bun:
   ```bash
   bun install
   ```
3. Copy `.env.example` to `.env` and configure your local environment:
   ```bash
   cp .env.example .env
   ```
4. Start the dev server:
   ```bash
   bun run dev
   ```

## Making Changes

1. Create a descriptive branch from `main`:
   ```bash
   git checkout -b feat/your-feature-name
   ```
2. Keep changes focused and well-scoped.
3. Run tests, linting, and formatting before committing:
   ```bash
   bun test
   bun run lint
   bun run format
   ```
4. Commit with clear messages (e.g., `feat: ...`, `fix: ...`, `docs: ...`, `refactor: ...`).
5. Open a Pull Request against `main` using the PR template.

## Reporting Issues

- Check existing issues before opening a new one.
- Use the Bug Report or Feature Request issue templates and include reproduction steps, environment details, and screenshots where helpful.
