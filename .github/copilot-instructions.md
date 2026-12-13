# Copilot Instructions

## Architecture

- NestJS 10 + TypeScript REST backend in `src/`; `AppModule` assembles domain modules: auth/users/email, profile/friends/exercises, workouts/templates, websocket, health, common, and the global `DatabaseModule`.
- PostgreSQL is accessed through `DatabaseService` (`src/database/database.service.ts`, global `DatabaseModule`) using a Drizzle `db` plus `pg` `pool`. Add domain tables in `src/database/schema.ts`; migrations are separate SQL files in `migrations/`.
- Follow the boundary: `*.controller.ts` validates/authenticates and calls `*.service.ts`; services contain Drizzle queries and domain rules; DTOs live in `dto/`, public response shapes in `responses/`, and module composition in `*.module.ts`.
- Most feature modules are independent but workouts are collaborative: blocks belong to a workout, assignments belong to a user plus exercise, and sets belong to an assignment (`src/database/schema.ts`). Preserve participant ownership and exercise availability checks in `WorkoutsService`.
- HTTP workout mutations broadcast fresh snapshots through `WebsocketGateway.emitWorkoutUpdated`; `WorkoutsController` does this after mutations, while Socket.IO sends `workout:updated`, `workout:joined`, and the corresponding rejection/error events.

## Authentication, errors, and API conventions

- Protected routes use `JwtGuard` and read `req.user.id` (the JWT `sub`). The Socket.IO handshake likewise requires `auth.token`, stores the user on the socket, and uses user/workout rooms.
- Return domain failures with `AppException(ErrorCode.X, status, meta)`, never ad-hoc HTTP bodies. Add any new code to `src/common/errors/error-codes.ts`; `GlobalExceptionFilter` formats `{ error: { code, message, ... } }` and translates via `LanguageService` using `Accept-Language` (`src/common/i18n/languages/{en,pl}.ts`).
- Define request validation with `class-validator` DTOs. Global validation enables `whitelist` and `forbidNonWhitelisted`; use `@Transform` for nullable/empty values when needed (see `CreateWorkoutDto.templateId`).
- Add Swagger decorators and update response DTOs for public APIs. Controllers set pagination headers via `normalizePagination`/`setPaginationHeaders` and return `{ items, meta }` internally; HTTP responses are arrays plus `X-Page`, `X-Limit`, `X-Total-Count`, and `X-Total-Pages`.
- Public HTTP paths expose camel-cased JSON. Preserve existing `toUserResponse`/response DTO mapping rather than leaking raw Drizzle records.

## Database and migrations

- Default local DB is `postgresql://postgres:postgres@localhost:5432/training`; Docker Compose supplies `postgres:5432/training` and applies migrations at container start.
- Add schema changes in `schema.ts` and a numbered, sorted SQL file in `migrations/` (for example `0014_move_allow_weight_increment_to_exercises.sql`). `scripts/migrate.js` tracks applied filenames in `schema_migrations` and runs each migration once.
- Use `drizzle-orm` query builders for ordinary CRUD and `sql``...``` for ranking/history/complex joins (examples: `ExercisesService`and raw counting). Keep UUID and enum-like status values explicit; status constants are in`workout-status.ts`, `friendship-status.ts`, and `ranking-metric.ts`.
- Numeric DB fields are represented by Drizzle/PostgreSQL types; services often convert them to numbers for response DTOs. Check existing response mapping before changing payload types.

## Workflows

- Install: `npm ci`. Local: `docker compose up --build` for PostgreSQL + API (migrations run automatically) or `npm run start:dev` against PostgreSQL.
- Build: `npm run build`; production entry: `dist/src/main.js` (`npm run start:prod`). Swagger is `/docs`; static uploads are served under `/uploads/` by `src/main.ts`.
- Database: `npm run db:migrate`; seed exercises with `npm run db:seed:exercises`; generation script is `npm run db:generate`. Set `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and optionally `JWT_*_EXPIRES_IN`, `EMAIL_VERIFICATION_EXPIRES_IN`, `FRONTEND_URL`, `PORT`, and `LOCAL_IP`.
- Tests: `npm test -- --runInBand` is the available Jest command (`jest.config.js` uses `*.e2e-spec.ts`). The suite is predominantly Nest testing-module e2e tests with mocked services/DatabaseService; `npm run test:e2e` references a missing `jest-e2e.json` in the current package, so use `npm test` unless that config is added.
- Deployment scripts migrate before replacing the backend container and check `/health`; review `deploy.sh` and `docker-compose.yml` together for server/network changes.

## Cross-cutting patterns and cautions

- Auth sessions and verification tokens store hashes, not raw refresh/verification tokens. Preserve Argon2 password handling and token hashing in `AuthService`; do not log secrets or tokens.
- Exercise removals are soft deletes (`isRemoved`); user-facing queries exclude removed exercises while admin list/get behavior differs (see `ExercisesService.listForAdmin/findForAdmin`).
- Websocket and HTTP mutation paths must remain in sync: after a workout mutation, fetch `getSnapshot(workoutId)` and emit to both workout and participant rooms; verify ownership/participant rules in the service, not only in the gateway/controller.
- Tests mock domain services and database providers heavily, especially in `test/workouts*.ts`, `test/exercises*.ts`, and `test/profile*.ts`; do not assume test setup creates a real PostgreSQL database.
