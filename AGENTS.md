# Admin App - Coding Agent Instructions

## Overview

The Admin App is a centralized management system for Ed-Fi Technology Suite deployments. It provides a unified interface for managing multiple Ed-Fi API instances across on-premises, cloud, or Starting Blocks environments.

## Project Structure

```none
packages/
├── api/           # NestJS backend application
├── fe/            # React frontend application
├── common-ui/     # Shared UI components with Storybook
├── models/        # Shared TypeScript models/types
├── models-server/ # Server-side specific models
└── utils/         # Shared utilities
```

## Key Technologies & Dependencies

### Frontend Stack

- **React** with TypeScript
- **Chakra UI** for component library
- **Vite** for build tooling
- **TanStack Query** for data fetching
- **React Router DOM** for routing
- **React Hook Form** for form management
- **Jotai** for state management

### Backend Stack

- **NestJS** framework
- **TypeORM** for database ORM
- **PostgreSQL** as primary database, or alternatively **Microsoft SQL Server**
- **Express Session** for session management
- **Passport** for authentication

### Development Tools

- **Nx** for monorepo management
- **ESLint** with TypeScript support
- **Prettier** for code formatting
- **Jest** for testing
- **Storybook** for component development
- **Node.js >=24.0.0** required (see `.nvmrc` for the exact pinned version)

### Key Commands

- `npm run build:fe` - Build frontend
- `npm run build:api` - Build API
- `npm run migrations:generate -- MigrationName` - Generate database migration
- `npm run migrations:run` - Run pending migrations
- `npm run migrations:run:mssql` - Run pending migrations against MSSQL
- `npm run test:api` - Run API tests. **REQUIRED**: always use this script, never `npx nx run api:test` directly. The script sets `NODE_OPTIONS=--experimental-vm-modules`; without it the specs fail with `Must use import to load ES Module … @nestjs/common`. To run a subset, pass the pattern through the script: `npm run test:api -- --testPathPatterns=<pattern>`
- `npm run test:fe` - Run frontend tests
- `npx nx run fe:test -- --testPathPatterns=<pattern>` - Run only the test files matching a pattern (works for any project except `api`, which must go through `npm run test:api`; `--testFile` is no longer supported)
- `npm run start:api:dev` - Run the API in watch mode (webpack rebuilds incrementally and restarts the API on each change)
- `npm run test:e2e:bdd` - Run the Playwright BDD E2E suite (requires the stack already running — see below for the full provisioning runner)
- `npm run lint:check` - Check linting
- `npm run storybook` - Start Storybook

## Development Guidelines

### Code Organization

- **Monorepo**: Use Nx workspace structure with clear package boundaries
- **Shared Code**: Common utilities in `utils/`, UI components in `common-ui/`
- **Models**: Separate client (`models/`) and server (`models-server/`) models
- **TypeScript**: Strict typing throughout the codebase

### Database Management

- **Migrations**: Always generate migrations for schema changes
- **TypeORM**: Use decorators and entities for database modeling
- **Multiple DBs**: Support for both PostgreSQL and MSSQL

### Authentication & Security

- **OIDC Integration**: Configurable identity providers
- **Session Management**: Express sessions with database storage
- **Machine Users**: Support for M2M authentication via OAuth
- **Encryption**: Sensitive data encrypted at rest

### Testing Strategy

- **Unit Tests**: Jest for both frontend and backend
- **E2E Tests**: Playwright (with `playwright-bdd`) for browser UI integration testing; see [Running Playwright E2E Tests](#running-playwright-e2e-tests) below
- **Storybook**: Component testing and documentation
- **Test Coverage**: Maintain good coverage across packages

### Code Quality

- **REQUIRED**: Obey the `.editorconfig` file settings at all times. The project uses:
  - UTF-8 character encoding
  - 2-space indentation
  - Spaces for indentation style
  - Final newlines required
  - Trailing whitespace must be trimmed
- **REQUIRED**: LF line endings are enforced repo-wide via `.gitattributes` (`* text=auto eol=lf`)
- **ESLint**: Enforce coding standards with TypeScript rules
- **Husky pre-commit hook**: A `husky` pre-commit hook runs `lint-staged`, which runs `eslint --max-warnings 0` on staged `.ts`/`.tsx`/`.js`/`.jsx` files. Commits with lint errors or warnings are blocked — fix them instead of bypassing the hook (`git commit --no-verify`).
- **Prettier**: Consistent code formatting
- **Code comments**: Default to no comments. Make the code say it: clear names, small named helpers or constants, types. Do not add JSDoc that restates a name or signature, comments that narrate what the next line does, or ticket IDs (history lives in git and the PR). Add a comment only for a non-obvious _why_ that no rename or extraction can express (a hidden constraint, a driver quirk, a workaround), in one short line. If you feel the need to write a long comment, simplify the code instead, or flag it to the user.
- **Semantic Release**: Automated versioning based on commit messages
- **PR Guidelines**: Use semantic commit messages (feat:, fix:, docs:, etc.)
- **REQUIRED**: Execute `npm run build` before submitting any changes and correct any build errors

## Common Development Tasks

### Adding New Features

1. **Plan**: Break down into smaller concepts
2. **Models**: Define TypeScript interfaces in appropriate packages
3. **Database**: Create migrations if schema changes needed
4. **Backend**: Implement NestJS controllers, services, DTOs
5. **Frontend**: Create React components, hooks, and pages
6. **Tests**: Add unit and integration tests
7. **Documentation**: Update relevant docs

### Working with Database

```bash
# Generate migration
npm run migrations:generate -- AddNewFeature

# Run migrations on PostgreSQL
npm run migrations:run

# Revert last migration
npm run migrations:revert
```

### Component Development

```bash
# Start Storybook
npm run storybook

# Build Storybook
npm run build-storybook:common-ui
```

### Running Playwright E2E Tests

The full Playwright BDD suite (`npm run test:e2e:bdd`) needs the whole stack running against it — Docker Compose services, the Admin App API/frontend, and Keycloak. Use `eng/testing/run-e2e-ui.ps1` to provision everything and run the suite in one step:

```bash
# Provision the stack (PostgreSQL for the Admin App database) and run the suite
pwsh ./eng/testing/run-e2e-ui.ps1

# Same, but against SQL Server for the Admin App database
pwsh ./eng/testing/run-e2e-ui.ps1 -DbEngine mssql

# Rebuild Admin App images first, then stop all services after the run
pwsh ./eng/testing/run-e2e-ui.ps1 -Rebuild -StopServices

# Skip the Ed-Fi v6 topology and @v1 scenarios, and keep an existing compose/.env
# (by default the script regenerates compose/.env from compose/.env.example)
pwsh ./eng/testing/run-e2e-ui.ps1 -SkipV1 -KeepEnvFile
```

The script checks prerequisites (Node dependencies, Playwright Chromium, TLS certificate) up front and tells you exactly what's missing. See [UI Playwright E2E Tests](eng/testing/README.md#ui-playwright-e2e-tests) for full options, what each step does, and troubleshooting. CI runs this same script against both `pgsql` and `mssql` via a matrix in `.github/workflows/run-e2e-ui.yml`.

If the stack is already running (e.g. via `eng/helpers/start-services-target.ps1`), you can run the suite directly:

```bash
npm run test:e2e:bdd
```

The suite runs 4 workers from one IP, so the API must have a raised `RATE_LIMIT_LIMIT` (the default of 100 requests per minute gives 429s). `run-e2e-ui.ps1` sets it to `100000` for its own run. When you start the stack yourself, set `RATE_LIMIT_LIMIT=100000` first (for example `$env:RATE_LIMIT_LIMIT = '100000'` before `start-services-target.ps1`). See [UI Playwright E2E Tests](eng/testing/README.md#ui-playwright-e2e-tests).

## Contributing

### Commit Message Format

Use semantic commit messages for automated versioning (see `release.config.mjs`):

- `feat:` / `feature:` - New features (minor version bump)
- `fix:` - Bug fixes (patch version bump)
- `docs:` - Documentation updates (no version bump)
- `refactor:` - Code improvements (patch version bump)
- `perf:` / `performance:` - Performance improvements (patch version bump)
- `test:` - Test updates (no version bump)
- `chore:` - Maintenance tasks (no version bump)
- `build:` / `ci:` - Build system or CI changes (no version bump)

### Pull Request Process

1. Create feature branch from `main`
2. Use semantic commit messages
3. Include unit tests for new functionality
4. Update documentation as needed
5. Ensure all checks pass

When creating a pull request, follow `.github/pull_request_template.md`:

1. Read the template file first, and use its sections as the PR body.
   Passing `--body` to `gh pr create` bypasses the template, so it will not be applied automatically.
2. **Why comes first and is the most important section.** Describe the motivation,
   the chosen approach, and rejected alternatives. Do not restate the diff.
3. **What is a short summary:** 3–5 bullets on architectural impact and behavior changes.
   Do not list files or narrate code line by line.
4. **Testing:** state what was run and how a reviewer can reproduce it.
5. Call out breaking changes and risks under Reviewer notes.
6. Fill every section. Do not leave template placeholders or HTML comments in the final body.
7. **Never invent the Why.** If the motivation is not clear from the issue, the
   conversation, or the commits, ask the user before creating the PR.
8. Use a Conventional Commit style title (e.g. `feat: paginate Run history in the browser`),
   since squash merges use it as the final commit message.
