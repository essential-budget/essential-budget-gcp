# E2E Test Suite Runbook

Playwright end-to-end suite for the full app stack (Vite frontend, Bun
backend, PostgreSQL, Redis, Firebase Auth Emulator).

**This suite never runs in CI** (decided 2026-06-12). Runs can afford long
time budgets, the full 5-browser matrix, and video artifacts that would be
too slow for a CI merge gate. One slice is not optional: the critical path
(`e2e/tests/smoke/` and `e2e/tests/security/` on chromium) runs from the
pre-push hook (`.githooks/pre-push`, via `bun run test:e2e:critical`) on
every push that changes anything outside the docs-only paths CI ignores,
and a failure refuses the push.

**Every test must be deterministic.** A test that passes only on retry
concludes nothing, so a "flaky" result is treated as a failure to fix
(make the wait/assertion deterministic), never as a pass. Flakiness is a
bug in the test, not an accepted cost. See "Determinism" below.

## Prerequisites

- PostgreSQL 18 accepting TCP connections on `localhost:5432` (see `docs/failure-archaeology.md`, "Local Postgres must be version 18")
- Docker running (Redis is started automatically via docker-compose)
- Firebase CLI installed (the auth emulator is started automatically)
- Playwright browsers installed: `npx playwright install`

Everything else (backend, frontend, Redis, emulator, DB reset, seeding) is
started by the harness itself.

## Commands

All commands run from the repo root. Every entry point resets the e2e
database first, so back-to-back runs are safe.

| Command                                 | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run test:e2e`                      | **Chromium only.** The everyday command - fast (~2 min) and deterministic at `retries: 0`, so a failure is a real bug. Does NOT run the other browsers (see `test:e2e:matrix`).                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `bun run test:e2e:matrix`               | **The cross-browser sign-off run.** All 5 browsers, resetting the DB between each project. Run this before merging anything browser-sensitive. The reset between projects is mandatory: in one shared run the five projects share one DB+user, so factory-created items (the history spec alone makes 108) and budgets (the create/ban/injection specs) multiply by 5 and blow past the per-budget item cap (250) and monthly budget-creation cap - 429s that look like failures but aren't. Slower engines (webkit, mobile-safari) carry `retries: 1` to absorb CPU-starvation timeouts on a busy machine; a real bug fails both attempts. |
| `bun run test:e2e:chromium`             | Chromium only, always resets the DB (no CI guard). Effectively the same coverage as `test:e2e`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `bun run test:e2e:fast <spec>`          | One spec file on chromium, no retries. Fastest iteration loop, e.g. `bun run test:e2e:fast e2e/tests/user-flows/budgets.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `bun run test:e2e:screenshots`          | **The full design-review capture.** Runs every spec on all four review projects - `mobile-chrome`, `mobile-chrome-dark`, `chromium`, `chromium-dark` - with `CAPTURE_SCREENSHOTS=1`, saving a final-state shot per test to `e2e/screenshots/<project>/<suite>/<test>.png` (gitignored). Phone and desktop, light and dark, so a colour bug can be told apart from a layout bug by reading the pair. ~40 min. For eyeballing rendering, not a gate.                                                                                                                                                                                          |
| `bun run test:e2e:screenshots:phone`    | Just `mobile-chrome`. The fast path when you only need to look at one phone render.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `bun run test:e2e:screenshots:palettes` | Phone light + dark (`mobile-chrome` + `mobile-chrome-dark`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `bun run test:e2e:screenshots:desktop`  | Desktop light + dark (`chromium` + `chromium-dark`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `bun run test:e2e:screenshots:dark`     | Just `mobile-chrome-dark`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `bun run test:e2e:screenshots:phones`   | Both phone engines (`mobile-chrome` + `mobile-safari`) - the cross-engine check, not the palette one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `bun run test:e2e:screenshots:themed`   | `chromium-themed` (receipt specs under an assigned custom theme). The custom-theme axis: use it to check a change holds outside the default palette.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `bun run test:e2e:smoke`                | Mutation pipeline smoke (~1 min): one real create/rename/delete round trip asserting each network call succeeds. Required before merging PRs that touch apps/mobile mutation paths or packages/sse-client.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `bun run test:e2e:critical`             | **The pre-push gate.** `e2e/tests/smoke/` plus `e2e/tests/security/` on chromium, no retries (~1-2 min). `.githooks/pre-push` runs it after the backend integration suite on every push that changes anything outside the docs-only paths CI ignores; neither runs in CI. Run it by hand to see the same result before pushing. |
| `bun run test:e2e:perf`                 | Production-build chunk-laziness suite (`playwright.prod.config.ts`, vite build + preview).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `bun run test:e2e:multi`                | Cross-instance SSE suite (`playwright.multi.config.ts`, two backend processes sharing Redis).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `bun run test:e2e:headed`               | Full matrix, headed browsers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `bun run test:e2e:ui`                   | Playwright UI mode (DB is reset once at launch).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `bun run test:e2e:debug`                | Playwright inspector.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `bun run test:e2e:report`               | Open the last HTML report.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `bun run db:reset:e2e`                  | Reset the e2e DB only (rarely needed by hand now).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Recommended workflow: iterate on chromium (`test:e2e:fast` per spec, then
`test:e2e` for the chromium suite); run `test:e2e:matrix` before sign-off.
WebKit and mobile-safari are the usual sources of browser-specific drift
(date inputs, drag interactions).

## Environment variables

The backend webServer gets its env from `BACKEND_ENV` in
`playwright.config.ts`. Three privileged-endpoint credentials are injected
automatically with arbitrary local-only defaults:

- `SYS_CHECK_API_KEY` - admin endpoints (`/api/admin/users/*` ban flow)
- `ADMIN_API_KEY` - the support desk's staff API (`/api/admin/support/*`), the `X-Admin-Key` second factor in front of the token and the `is_staff` check. `tests/security/staff-routes.spec.ts` proves the chain on every route the staff router registers, reading that list from `apps/backend/src/scripts/print-staff-routes.ts` through `runBackendScript` in `e2e/utils/backend-script.ts` (the same child-process runner `scheduled-jobs.ts` uses). The staff persona is `STAFF_USER`, flagged by the seed script with `fn_set_staff`.
- `CRON_AUTH_TOKEN` - the one remaining `/cron` endpoint, `register-app-version`. Scheduled jobs no longer have HTTP routes (D-022); a spec that needs one to have run calls `runScheduledJob` in `e2e/utils/scheduled-jobs.ts`, which runs the same entrypoint the deployed Cloud Run Job runs.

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
- **Fresh users** (`utils/fresh-user.ts`): sign up a brand-new emulator user
  (unique email per invocation) for onboarding journeys that require zero
  budgets and an incomplete welcome; pair with the exported
  `setupAuthentication` from `fixtures/auth.fixture.ts` on a fresh browser
  context. `utils/test-db.ts` can mark such a user premium via the same
  manual-override seam the seed script uses for the fixture user.
- **Receipt seeding** (`utils/receipt-seeding.ts`): upload a fixture image
  through the real parse pipeline (stubbed vision) and backdate it via the
  review PATCH, so one image can seed many distinct eligible receipts. Used
  by `user-flows/receipt-first-journey.spec.ts`, the receipt-first unicorn
  journey (welcome fork -> sync with the AI build stubbed -> review -> apply
  with backdated History); its classic counterpart is
  `user-flows/classic-budget-regression.spec.ts` (classic tabs, More menu,
  and onboarding unchanged).
- **Receipt-first staging** (`utils/receipt-first-staging.ts`): the single
  home for the receipts-first fixture vocabulary - which fixture image is
  which merchant (`WALMART_FIXTURE`, `CAFE_FIXTURE`) and the run-relative
  month anchor (`monthFirst`) every seeded date is built from - plus the
  ready-to-build staging walk the marketing captures use. The journey spec
  and the documentation captures stage their own walks but import the
  fixtures and the anchor from here, so all three always describe the same
  period grid.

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
5. **One copy of every helper.** A spec must never re-declare something
   `utils/` already exports: import it, or give the local one a different
   name. Nothing lints or type-checks `e2e/`, so two copies of a helper drift
   apart silently - one suite moves, the other keeps asserting the old
   behavior, and neither fails. `scripts/dev/check-e2e-util-duplication.ts`
   enforces this (it runs inside `bun run verify`, so the loop gate's static
   leg catches it) and self-tests first, so a detector that stops matching
   fails loudly instead of reading as green.

## Determinism (no flaky tests)

A flaky test - one that passes only when retried - proves nothing: a green
run can no longer be trusted to mean the code works. So flakiness is a bug
in the test, fixed like any other bug:

- **A "flaky" result is a failure.** When a run reports a test as flaky,
  fix the test before moving on. Do not let the retry stand as a pass.
- **Fix the cause, do not paper over it.** The usual causes here are races,
  not randomness: waiting on a fixed timeout instead of a condition, racing
  Ionic's input hydration, clicking before an overlay/animation settles, or
  reading a virtualized grid before rows mount. Replace the racy step with
  a condition (`expect(...).toBeVisible()`, `waitForResponse`, or an
  `expect(async () => {...}).toPass()` retry block around the
  fill-and-verify), or assert the deterministic invariant rather than a
  non-deterministic count (see `perf-tab-buffering`: it asserts flush
  correctness, not an unstable refetch count).
- **Prove the fix.** Re-run the spec several times (and on a settled
  machine - see Known gotchas) before calling it stable; a single green
  run does not show a race is gone.
- **`retries: 1` exists only to flag flakes, not to bless them.** The
  config retries once so a flaky test surfaces as "flaky" rather than
  silently passing; that label is a to-do, not an all-clear. `test:e2e:fast`
  runs with `--retries=0` for exactly this reason - use it while
  stabilizing a spec so a flake is an unambiguous red.

## Reports and artifacts

- HTML report: `e2e/playwright-report/` (open with `bun run test:e2e:report`)
- Traces: recorded on first retry; open with `npx playwright show-trace <zip>`
- Videos: kept for every failure (local runs)
- Screenshots: on failure
- Raw artifacts: `e2e/test-results/`
- Organized capture: set `CAPTURE_SCREENSHOTS=1` (the `test:e2e:screenshots*`
  scripts do this) to save a final-state screenshot of **every** test to
  `e2e/screenshots/<project>/<suite>/<test>.png` (gitignored). It is an automatic
  fixture in `fixtures/auth.fixture.ts` (NOT a top-level `afterEach` - that would
  only attach to the first spec a worker loads). Multi-context fixtures capture
  their own page before closing, with a suffix: `-stranger` (strangerPage,
  bothUsers), `-client-2` (secondClientPage), `-primary` (bothUsers). The dynamic
  `authenticateAs` factory (only `admin-ban`, API-focused) is not auto-captured.
  Capture specs (e.g. `receipt-community-charts`) also save named crops via
  `screenshotPath()` in `utils/screenshots.ts`. Off by default - normal runs pay
  nothing for it.
- Every capture script routes through `scripts/testing/capture-screenshots.sh`,
  which takes a project list, runs each as its own Playwright invocation with a
  DB reset in between, and prints a per-project shot count at the end. It does
  not stop at the first project with failing specs (a failing spec still writes
  its final-state screenshot, and stopping would cost every project after it),
  but it does exit non-zero and name them. `global-setup.ts` wipes only the
  folders of the projects named on the command line, so each folder mirrors
  exactly the specs that just ran.
- `capture-screenshots.test.ts` self-tests the wiring before any run starts: a
  script naming a Playwright project that no longer exists would otherwise
  capture nothing and leave a stale folder behind that reads as fresh.

## Known gotchas

- The Firebase Auth Emulator keeps running between runs (it is started
  detached). That is fine; setup reuses it and re-creates users idempotently.
- `page.waitForLoadState('networkidle')` is unreliable here because the SSE
  stream never goes idle; wait on specific responses or elements instead.
- The seeded budget IDs are well-known UUIDs (`...0001` Test Budget,
  `...0002` Stranger Budget) - see `scripts/database/e2e/seed-e2e-data.ts`.
- **If a run is mysteriously slow or everything times out, suspect the
  machine, not the tests.** These runs launch real browsers + Vite +
  multiple backends; back-to-back full matrices on an already-busy box can
  drive the load average into the hundreds and make every action hit its
  timeout. Quick check: `bun run test:e2e:smoke` is a one-test mutation
  round trip that passes in ~40s on a healthy machine - use it as a health
  probe. If it's slow or fails, check `uptime` (load average) and
  `vm_stat` (free pages / swap) before touching any spec; let the machine
  settle or reboot, then re-run. The smoke spec's real job is the
  pre-merge mutation gate, but its fixed, known-good shape also makes it a
  good environment litmus test.
