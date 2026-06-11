# E2E Test Suite Runbook

Playwright end-to-end suite for the full app stack (Vite frontend, Bun
backend, PostgreSQL, Redis, Firebase Auth Emulator).

**This suite is run manually, never in CI** (decided 2026-06-12). Runs can
afford long budgets, the full browser matrix, video artifacts, and
network-throttled scenarios that would be too slow or flaky for a merge gate.

## Prerequisites

- PostgreSQL running locally (`brew services start postgresql@17`)
- Docker running (Redis is started automatically via docker-compose)
- Firebase CLI installed (the auth emulator is started automatically)
- Playwright browsers installed: `npx playwright install`

Everything else (backend, frontend, Redis, emulator, DB reset, seeding) is
started by the harness itself.

## Commands

All commands run from the repo root. Every entry point resets the e2e
database first, so back-to-back runs are safe.

| Command | What it does |
|---|---|
| `bun run test:e2e` | Full 5-browser matrix. The sign-off run. |
| `bun run test:e2e:chromium` | Chromium only. The default while iterating. |
| `bun run test:e2e:fast <spec>` | One spec file on chromium, no retries. Fastest iteration loop, e.g. `bun run test:e2e:fast e2e/tests/user-flows/budgets.spec.ts` |
| `bun run test:e2e:smoke` | Mutation pipeline smoke (~1 min): one real create/rename/delete round trip asserting each network call succeeds. Required before merging PRs that touch apps/mobile mutation paths or packages/sse-client. |
| `bun run test:e2e:headed` | Full matrix, headed browsers. |
| `bun run test:e2e:ui` | Playwright UI mode (DB is reset once at launch). |
| `bun run test:e2e:debug` | Playwright inspector. |
| `bun run test:e2e:report` | Open the last HTML report. |
| `bun run db:reset:e2e` | Reset the e2e DB only (rarely needed by hand now). |

Recommended workflow: iterate on chromium (`test:e2e:fast` per spec, then
`test:e2e:chromium` for the suite); run the full `test:e2e` matrix before
sign-off. WebKit and mobile-safari are the usual sources of browser-specific
drift (date inputs, drag interactions).

## Environment variables

The backend webServer gets its env from `BACKEND_ENV` in
`playwright.config.ts`. Two privileged-endpoint credentials are injected
automatically with arbitrary local-only defaults:

- `SYS_CHECK_API_KEY` - admin endpoints (`/api/admin/users/*` ban flow)
- `CRON_AUTH_TOKEN` - cron job endpoints (`/cron/*`)

Specs that exercise those endpoints import the same values from
`e2e/fixtures/test-env.ts`, so backend and test always agree. Override by
exporting the real env vars before running.

## Architecture

- **Setup** (`tests/setup/global.setup.ts`): verifies Postgres, starts
  Redis/emulator if needed, seeds the DB, creates the two emulator users
  (`testuser@e2etest.com`, `stranger@e2etest.com`), and saves storage states.
- **Auth** (`fixtures/auth.fixture.ts`): the app's login UI is Google-only,
  so tests authenticate by injecting Firebase auth state into IndexedDB
  before page load. Fixtures: `authedPage`, `strangerPage`,
  `secondClientPage` (same user, second context, for multi-client/SSE
  tests), `bothUsers`, `authenticateAs`.
- **API factories** (`utils/api-factory.ts`): create budgets, accounts,
  categories, and items through the real backend API. Use these to build
  spec-scoped data instead of clicking through the UI or reusing seeds.
- **UI helpers** (`utils/test-helpers.ts`): grid/modal interaction helpers,
  plus `resolveEvent` / `undoHistoryItem` for the resolve lifecycle.
- **Network capture** (`utils/network-capture.ts`): `RequestMonitor`,
  `captureRequestBodies`, `actAndWaitForResponse` for chunk-laziness and
  payload assertions.

## Working agreements

1. **A failing test is a bug report until proven stale.** Verify intended
   behavior in the running app before changing any assertion. Never loosen
   the security specs (xss, sql-injection) to make them pass.
2. **Spec independence.** Every spec creates its own data with a unique
   test-scoped prefix (e.g. `` `MySpec-${Date.now()}` ``) and never depends
   on another spec's leftovers or ordering. The seeded Test Budget is for
   setup verification only.
3. **Stable selectors.** Prefer `data-testid` and accessible roles; add
   testids to the app where missing rather than encoding DOM structure.
4. **Determinism over sleeps.** Wait on conditions (network response,
   element state, SSE-driven UI change), never fixed timeouts, except where
   the assertion is about time itself (confirmation-timer tests).

## Reports and artifacts

- HTML report: `e2e/playwright-report/` (open with `bun run test:e2e:report`)
- Traces: recorded on first retry; open with `npx playwright show-trace <zip>`
- Videos: kept for every failure (local runs)
- Screenshots: on failure
- Raw artifacts: `e2e/test-results/`

## Known gotchas

- The Firebase Auth Emulator keeps running between runs (it is started
  detached). That is fine; setup reuses it and re-creates users idempotently.
- `page.waitForLoadState('networkidle')` is unreliable here because the SSE
  stream never goes idle; wait on specific responses or elements instead.
- The seeded budget IDs are well-known UUIDs (`...0001` Test Budget,
  `...0002` Stranger Budget) - see `scripts/database/e2e/seed-e2e-data.ts`.
