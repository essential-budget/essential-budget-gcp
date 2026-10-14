# Repository instructions

App-specific standards and working agreements for this repository.

---

## FORBIDDEN COMMANDS

**NEVER run, even when asked:** `gcloud run deploy`, `firebase deploy`, `migrate-prod-db.sh`, `reset-local-db.sh`. Deployments and migrations are CI/CD only: write the code and migration files, do not run them.

---

## ENGINEERING STANDARDS

### Reuse and maintainability

- Search relevant code and `packages/shared/` before introducing new functionality. Reuse established money, date, authentication, and mutation utilities, and existing dependencies such as `date-fns` and `zod`.
- Keep responsibilities cohesive and interfaces testable. Extract shared logic when implementations share a responsibility and should change together; do not introduce abstractions solely to eliminate similar-looking code or meet a line count.
- Infer schema types with `z.infer<typeof Schema>` and avoid `any`.

### Security

**Authenticated API routes:** use `requireAuth` (or the route's established authentication middleware), reuse `c.get('pgUser')` / `c.get('pgUserId')`, validate inputs with Zod, and enforce the resource's authorization in SQL. `requireAuth` already loads the PostgreSQL user; do not call `ensurePostgresUser()` again in the handler. Public and webhook routes retain their explicit public-access or signature-verification contracts, not blanket user authentication.

**SQL Security:**

- Parameterized queries only: `sql\`WHERE id = ${id}\`` ✅
- Never concatenate: `"WHERE id = '" + id + "'"` ❌
- All mutations in single ACID transaction via `executeInTransaction()`
- Pass the same `transactionClient` to child repositories so their queries stay inside that transaction.

**TOCTOU Race Conditions:** Never check-then-act separately.

```typescript
// ❌ Check then act (race condition)
const isOwner = await sql`SELECT ... WHERE permission = 'owner'`;
await sql`UPDATE ...`; // State may have changed!

// ✅ Atomic: embed check in WHERE
const result = await sql`UPDATE ... WHERE permission = 'owner' RETURNING *`;

// ✅ Lock rows in transactions
const [row] = await sql`SELECT ... FOR UPDATE`;
```

**Atomic RLS Pattern:** Every budget-data mutation must embed the required `budget_access` permission check in SQL. Non-budget entities use their own ownership or access rules; they must not acquire a fictitious budget dependency.

```typescript
// ✅ INSERT with atomic RLS
INSERT INTO accounts (...) SELECT ... WHERE EXISTS (
  SELECT 1 FROM budget_access ba
  WHERE ba.budget_id = ${budgetId}::uuid
    AND ba.shared_with_user_id = ${pgUserId}::uuid
    AND ba.permission IN ('edit', 'owner')
)

// ✅ UPDATE with atomic RLS
UPDATE accounts a SET ... WHERE a.id = ${id} AND EXISTS (
  SELECT 1 FROM budget_access ba WHERE ba.budget_id = a.budget_id
    AND ba.shared_with_user_id = ${pgUserId}::uuid ...
)

// ✅ DELETE with atomic RLS
DELETE FROM accounts a WHERE a.id = ${id} AND EXISTS (...)

// ✅ SELECT FOR UPDATE with RLS via JOIN
SELECT h.* FROM history h
INNER JOIN budget_access ba ON ba.budget_id = h.budget_id
WHERE ... AND ba.shared_with_user_id = ${pgUserId}::uuid
FOR UPDATE OF h
```

**Other:** No `dangerouslySetInnerHTML`. Rate limit AI endpoints (100/day). File uploads: 2MB max, validate MIME.

### Git discipline

Do not `git add`, `git commit`, `git push`, or create a PR on your own initiative. When explicitly authorized, perform the requested action without asking me to do it instead. Show diffs when asked. Always work on a branch; never commit or push directly to `main`, and never force-push. I review and merge PRs.

**Branch names** follow the [Conventional Branch](https://conventionalbranch.org/) convention: `<type>/<short-kebab-description>`. Types: `feature/` (`feat/`), `fix/` (`bugfix/`), `hotfix/`, `chore/`, `release/`. Lowercase `a-z`/`0-9`/hyphens only; no spaces, underscores, or leading/trailing/consecutive hyphens. The description says what the change does (`fix/stale-receipt-link`), not a plan/finding ID. Optionally lead the description with a ticket number (`feature/issue-123-new-login`). Trunk branches (`main`) take no prefix.

**Version bumping:** NEVER revert the `apps/mobile/package.json` `version` bump. It is the frontend cache-bust / PWA update signal: if it is not bumped, deployed clients will not pick up the new frontend. Running `bun run` scripts (build/test/lint/type-check) auto-increments the patch via `scripts/increment-version.js`, so a bumped version in the diff is expected, not noise. Do not `git checkout`/reset that file to "clean up the diff". Before creating a PR, ensure `version` is at least one patch above `main`; if it is not bumped, bump it (a single patch increment over `main`).

### Dead code

Delete unused code. Walk ancestry—delete newly-unused imports. Never comment out code.

### UI timing and layout

- Elements needed by observers must be mounted when observation starts. Do not gate mounting on the measurement that the observer is supposed to produce.
- Coordinate layout-dependent animations with the component's actual measurement and lifecycle. Distinguish initial animations from updates so unrelated renders do not replay them.
- Choose conditional rendering, CSS visibility, scheduling, and refs or state according to the component's behavior; there is no single hiding or timing technique for every loading state.
- Avoid unconditional state updates during render and verify affected mount, resize, and update paths.

### Page-load dependencies

**A page is not a bootstrap coordinator.** Authentication, PostgreSQL user creation, username, settings, premium status, consent, feature flags, and other session-wide prerequisites must have one owner in the app bootstrap layer (for example `AuthContext`, `AppContext`, or a centralized user-scoped service). Pages consume that state; they must not initialize it again.

For complex loading flows or performance regressions, map the request dependencies before changing them.

- Start independent frontend and backend reads concurrently with `Promise.all()` or independent effects. Serialize only when required by data dependencies, side-effect ordering, or resource limits, not merely convenient code order.
- Put small session-wide fields in the existing startup/login contract and hydrate shared state once. Do not add `login`, `setUser`, `getUsername`, `getSettings`, consent, entitlement, or similar mount requests to every page.
- Reuse data already loaded by middleware or bootstrap. Backend handlers must use values such as `c.get('pgUser')` instead of querying the same user again.
- Gate only the request or content that actually requires the prerequisite. Do not block unrelated page data, public metadata, layout, or owner-only content behind a community/authenticated check.
- A public or signed-out route must never wait on an authenticated endpoint. Render an explicit signed-out state when authentication is required.
- Shared prerequisite services must be user-scoped, deduplicate in-flight requests, reset on sign-out/account switch, and ignore stale responses from an earlier user generation.
- Model prerequisite state explicitly (`unknown`, `checking`, `ready`/`required`, `error`). A network failure is not equivalent to either permission granted or permission denied.
- Bound fallback checks with a timeout and limited retries, then render a recoverable error with retry. Never leave a page on an indefinite spinner.

**Required review and tests for cross-page prerequisites:**

1. Search all pages and consumers before changing the prerequisite. Migrate every duplicate implementation in the same change.
2. Test that bootstrap-hydrated state makes no fallback request.
3. Test concurrent callers make one request.
4. Test sign-out/account switching cannot publish a stale result.
5. Test errors remain distinct from allowed/required states.
6. Test signed-in/signed-out and owner/non-owner paths when those distinctions exist.
7. For a loading-performance regression, inspect a HAR or equivalent request trace and verify that no independent request is serialized behind the slow request.

### No em dashes in user documentation

Never use em dashes (`—`, U+2014) in any file under `docs/user-documentation/`. Use a comma, colon, semicolon, period, parentheses, or a hyphen `-` instead — pick whatever fits the sentence.

This rule applies only to `docs/user-documentation/`. Engineering docs, code comments, commit messages, and PR descriptions are unaffected.

The user-documentation tree is published to a static Astro site for end users; this is its editorial style.

### American English in user-facing prose

The product is hosted only in the United States. Write American English (en-US) in every string and page a user reads: `docs/user-documentation/`, in-app copy, and support replies. Do not write British English.

Never use British checkbox language: **tick**, **ticked**, **untick**. Write **select**, **check**, or **clear**, matching the control. Copy UI labels verbatim from the app; those labels must themselves be American English.

Other British forms to avoid: colour, organise, behaviour, labelled, cancelled, grey (the color), neighbouring, towards, summarise, acknowledgement, whilst, favourite, learnt.

Engineering docs, code identifiers, and comments are unaffected, except that new user-visible strings in code follow this rule.

---

## QUICK REFERENCE

### Architecture

- **Frontend:** Ionic 8 + React 19 + TypeScript + SASS (NO Tailwind)
- **Backend:** Bun + Hono + PostgreSQL + Cloud Run
- **Shared:** Zod schemas in `packages/shared/`
- **Admin:** Next.js 16 + shadcn/ui at `apps/admin`, run locally on `127.0.0.1:3100`, never deployed; no admin surface in mobile (D72 to D77)

### Docker Build

Single Dockerfile at `apps/backend/Dockerfile`. **Must run from repo root:**

```bash
docker build -f apps/backend/Dockerfile -t backend .
```

- CI/CD uses this via `deploy-backend.yml`
- CVE exclusions: `.trivyignore` (reads dynamically in workflow)
- Security patches: `apt-get upgrade` pulls from Debian security mirrors

### Schema Layers

| Layer      | Location                   | Format         | Example                         |
| ---------- | -------------------------- | -------------- | ------------------------------- |
| Database   | `migrations/*.sql`         | `snake_case`   | `sort_order`, `is_ai_generated` |
| Zod/API    | `packages/shared/schemas/` | abbreviated    | `sort`, `ai`                    |
| Repository | backend only               | maps DB ↔ API | `findById()` transforms         |

**Double validation:** Frontend validates before sending, backend validates before processing.

**Adding fields checklist:**

1. Zod schema in `packages/shared/schemas/`
2. DB migration (if persisted)
3. Repository transformation
4. Grep for field extraction patterns that might drop it

### Database Conventions

| Object     | Convention                                | Examples                                 |
| ---------- | ----------------------------------------- | ---------------------------------------- |
| Functions  | `fn_` prefix                              | `fn_create_user`, `fn_calculate_balance` |
| Procedures | `sp_` prefix (legacy, prefer functions)   | `sp_delete_budget`                       |
| Views      | `v_` prefix (core) or descriptive (admin) | `v_users`, `engagement_dashboard`        |
| Tables     | plural `snake_case`                       | `users`, `budgets`, `audit_logs`         |
| Indexes    | `idx_{table}_{columns}`                   | `idx_users_email`                        |

**Functions vs Procedures:** Always prefer functions (99%). Procedures only for COMMIT/ROLLBACK within routine.

**No RAISE NOTICE in runtime functions** — hurts performance at scale. Use RAISE EXCEPTION for errors only.

### Database Permissions

| Role       | Purpose                             |
| ---------- | ----------------------------------- |
| `db_owner` | Owns objects, can CREATE/DROP/ALTER |
| `db_app`   | Runtime CRUD only                   |

```sql
CREATE TABLE my_table (...);
ALTER TABLE my_table OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON my_table TO db_app;
```

### Migration Safety

1. **Read existing function** before modifying: `grep -A 50 "CREATE.*FUNCTION fn_name" apps/backend/migrations/*.sql`
2. **Verify tables exist** before referencing: `grep -n "CREATE TABLE.*table_name" apps/backend/migrations/*.sql`
3. **Minimal changes only** — don't refactor unrelated code
4. **Idempotent:** `IF NOT EXISTS`, `CREATE OR REPLACE`, `ADD COLUMN IF NOT EXISTS`
5. **Test affected feature** after migration

### Critical Patterns

- **Mutations:** All mutations flow through `useApiRequest`. Two patterns exist — see `/docs/core-platform/architecture/mutation-pipeline.md` for the full architecture and sequence diagrams.

```typescript
const { request, requestOrThrow } = useApiRequest();

// ✅ Pattern A: Creates & deletes — pass (opts) so correlationId flows through
const handleDelete = async () => {
  setIsDeleting(true);
  await request((opts) => budgetTrackerService.deleteBudget(id, opts), {
    context: 'delete budget',
    successMessage: 'Budget deleted',
    optimistic: true, // Instant UI removal
    awaitSSEConfirmation: true, // 2s timeout, reconnects if missed
    onSuccess: () => onClose(),
    onSettled: () => setIsDeleting(false), // Guaranteed cleanup (like finally)
  });
};

// ✅ Pattern B: Updates — service calls executeMutation() internally (always optimistic)
const handleUpdate = async () => {
  await request(
    (opts) => flowApiService.updateFlow(id, { nm: 'New Name' }, opts),
    {
      context: 'update flow',
      awaitSSEConfirmation: true,
      onVersionConflict: (currentVersion, currentData) => {
        // Show conflict resolution UI (omit for default toast)
        setConflictData({ version: currentVersion, data: currentData });
      },
    },
  );
};

// ✅ requestOrThrow for modals — StandardModalLayout catches the error
const handleSave = async () => {
  await requestOrThrow(
    (opts) => budgetTrackerService.saveFlow(flow, true, opts),
    { context: 'save flow', awaitSSEConfirmation: true, showErrorToast: false },
  );
  onClose(); // Only reached on success
};

// ✅ Non-budget entities (themes, icon sets)
await request((opts) => themeApiService.delete(themeId, opts), {
  context: 'delete theme',
  awaitSSEConfirmation: true,
  sseRequiresBudget: false,
});
```

**Key rules:**

- Always pass `(opts)` to service — without it, correlationId won't reach the backend and SSE matching fails
- Always use `awaitSSEConfirmation: true` for mutations that affect displayed data
- Use `optimistic: true` for creates/deletes (Pattern A). Updates are always optimistic via `executeMutation` (Pattern B)
- Use `requestOrThrow` in `StandardModalLayout` `onSave` handlers with `showErrorToast: false`
- Use `sseRequiresBudget: false` for theme/icon-set mutations (no budget context)
- `executeMutation` entity keys must include budgetId: `budget:{budgetId}:{type}:{id}`

- **Low-level fetch:** `fetchWithAuth` (includes correlation ID) - use when `useApiRequest` isn't suitable
- **Navigation:** `useNavigation` hook (not raw `useHistory`)
- **Dates:** Use `DateUtils.toDateAtNoonUTC()` for date-only operations, not raw `new Date()` schedule arithmetic. Backend dates arrive at noon UTC while the frontend uses noon local time; normalize with `DateUtils.toDateAtNoon(backendDate)` before comparing. Do not normalize with `setHours(0, 0, 0, 0)`. See [date patterns](docs/core-platform/development/patterns/date-patterns.md).
- **Money:** All currency values are integer **minor units (cents)** end to end: stored in `integer` columns, validated as `z.number().int()`, and computed in cents. NEVER represent money as floats/decimals/dollars in storage, schemas, or math — JS floating point makes dollar arithmetic wrong (`0.1 + 0.2 !== 0.3`), so sums/diffs/comparisons silently corrupt. Convert to major units ONLY at the display boundary, and ONLY through `NumberUtils` (`formatCurrency(cents, cur)` for display; `currencyToMinorUnits`/`currencyToMajorUnits` for input parse/seed). Never hand-roll money math (`value / 100`, `* 100`, `.toFixed(2)`) or a private currency formatter (`new Intl.NumberFormat(...)`, `'$' + x`) — those are the duplication/precision bugs this rule exists to prevent.
- **Premium checks:** Use `isPremium` field, not `subscriptionStatus === 'active'`
- **Modals:** ALL dialogs MUST use `StandardModalLayout`. Async `onSave`/`onNext`/`onBack` handlers get automatic 5s timeout, spinner, and error toast. Let errors propagate—don't wrap in try/catch for toast display.
  - Rendering: `StandardModalLayout` renders its header (title + Save/Close buttons) via `EBToolbar` as native `<button>` elements with `aria-label`/`title` (e.g. "Save"), NOT `ion-button`. There is no `ion-toolbar`/`ion-title` in modals or page headers. In tests, target `getByRole('button', { name: 'Save' })`; in e2e use the `clickSaveButton` helper.
  - `ConfirmDeleteDialog` confirm buttons are labeled like the dialog title (e.g. "Delete Item"), not "Confirm Delete".
- **Row Level Security:** This is a personal finance application with Plaid bank linking integration. Both reads and mutations must enforce the resource's access policy in SQL. All budget data access (budgets and all related tables) must verify the user has the necessary BudgetPermission ('read', 'edit', or 'owner') for the operation, which is granted in the budget_access table. Non-budget entities enforce their own ownership or access rules.
- **User IDs:** Two distinct ID types exist—NEVER mix them:
  - `pgUserId` (PostgreSQL UUID): For ALL database operations. Parameter name must be `pgUserId`, not `userId`.
  - `firebaseUid` (Firebase string): ONLY for SSE routing. Repositories get this from options, not parameters.
  - Routes pass `pgUserId` to repository methods. Never pass `firebaseUid` to repository methods.

```typescript
// ✅ Correct route handler pattern
async (c) => {
  const budgetId = c.get('budgetId')!;
  const pgUserId = c.get('pgUserId')!; // From requireBudgetAccess middleware
  const options = getRepositoryOptions(c); // Contains firebaseUid for SSE
  const repo = createFlowRepository(options);
  await repo.delete(pgUserId, budgetId, flowId); // pgUserId first param
};

// ❌ WRONG: Using user.uid (Firebase UID) for repository calls
const user = c.get('user');
await repo.delete(user.uid, budgetId, flowId); // SECURITY BUG!
```

### Commands

Before committing code changes, run relevant tests plus lint and type-check for affected workspaces. Run builds when changes affect runtime code, dependencies, or build configuration; use the full commands below for cross-workspace changes. Documentation-only changes need formatting, link, and content checks rather than an application build. These scope-based checks do not replace or bypass the repository hooks or the required smoke gate below. Report which checks ran, failures, and anything not verified.

```bash
bun run build && bun run lint && bun run type-check  # Full workspace checks
bun run test  # Run workspace test scripts with their configured runners
bun run test:e2e:smoke  # Mutation smoke gate (~1 min): REQUIRED before merging any PR touching apps/mobile mutation paths or packages/sse-client
```

**Why the smoke gate:** unit tests mock the request/retry seam, so a broken
mutation pipeline can pass them (PR #470 shipped exactly that: every
POST/PUT/DELETE failed app-wide). The smoke spec runs one real
create/rename/delete round trip and asserts each network call succeeds.

The repo-tracked pre-push hook (`.githooks/pre-push`) enforces this: on
every local push whose commits change anything outside the docs-only paths
`ci.yml` ignores, it runs `bun run test:backend` (the same backend unit
command as CI, including dependency builds and per-file process isolation),
then `bun run test:integration` (the backend integration suite), and then
`bun run test:e2e:critical` (`e2e/tests/smoke/` and `e2e/tests/security/` on
chromium) before the push leaves the machine. The integration and e2e
suites do not run in CI (the `Critical Path E2E` job was removed 2026-08-23;
both need docker, postgres, redis and the Auth emulator). The
hook itself does not run in CI either: `bun install`'s postinstall skips
`core.hooksPath` when `CI` or `GITHUB_ACTIONS` is set, the hook no-ops when
either is set, and workflow `git push` steps use `--no-verify`. Run the
smoke gate directly anyway when you touch those paths, because it is the
fast feedback loop and the local hook is the backstop. The rest of the
Playwright suite stays local and manual.

### Testing Patterns

**Test Framework:** Vitest for frontend (`apps/mobile`), Bun test for backend (`apps/backend`).

Do not use `bun test` for mobile tests; their `vi.mock()` and `vi.hoisted()` setup requires Vitest.

**Running Tests:**

```bash
# Mobile tests (uses Vitest)
cd apps/mobile && bun run test              # All tests
npx vitest run path/to/file.test.ts         # Single file

# Backend tests (uses Bun)
cd apps/backend && bun test                 # All tests
bun test integration-tests/file.test.ts     # Single file
```

- Use `vi.hoisted()` for mock variables referenced by `vi.mock()` factories when imports initialize singletons or services.
- Mock Firebase modules in unit tests whose imports trigger Firebase initialization. The `GoogleAuthProvider` mock must be constructible; use a class matching the members used by the test.
- Reuse typed test helpers for required entity fields. See [unit test patterns](docs/core-platform/testing/unit-test-patterns.md) for mocking and fixture examples.

---

## DEFECT LOG

Every defect candidate found while working (docs verification, support
triage, code reading) is logged to `docs/defects/defects.md`; fixed or
dismissed entries move to `docs/defects/defects-resolved.md`. IDs are
permanent sequential `D-NNN` numbers shared across both files. Read
`docs/defects/CLAUDE.md` before logging or resolving an entry. Logging is
not fixing: entries are acted on only when I direct it.

## CUSTOMER SUPPORT EMAILS

When the user pastes a customer support email or question and asks for help replying (or pastes verbatim email text without other framing), follow the **Support email triage** workflow in `docs/user-documentation/CLAUDE.md`. Output is a paste-ready draft reply plus, if the docs do not cover the question, a redacted entry logged to `docs/plans/support-questions.md`. Do not draft a reply or log anything before reading that section.

## Review and verification

Before handing off a change, review the diff for correctness, regressions, security, and appropriate test coverage. Report verification performed, any failures, and remaining uncertainty.

---

Detailed guides: [documentation index](docs/README.md), [architecture](docs/core-platform/architecture/overview.md), [API reference](docs/core-platform/architecture/API_REFERENCE.md), [integration testing](docs/core-platform/testing/testing.md), [unit test patterns](docs/core-platform/testing/unit-test-patterns.md), [modal patterns](docs/core-platform/development/patterns/modal-patterns.md), [chart mouse events](docs/core-platform/development/patterns/d3-chart-mouse-events.md), and [mutation pipeline](docs/core-platform/architecture/mutation-pipeline.md).
