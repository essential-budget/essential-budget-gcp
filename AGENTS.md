# CLAUDE.md

Critical rules for Claude Code in this repository.

---

## FORBIDDEN COMMANDS

**NEVER run, even when asked:** `gcloud run deploy`, `firebase deploy`, `migrate-prod-db.sh`, `reset-local-db.sh`. Deployments and migrations are CI/CD only: write the code and migration files, do not run them.

**Git (`git add` / `git commit` / `git push`) and PR creation (`gh pr create`):** do not do these on your own initiative. But when I explicitly tell you to (for example "commit this", "you may commit and create a PR", "push it"), just do it: do not argue, re-explain this rule, or insist that I run it myself. Always work on a branch (never commit or push directly to `main`), and never force-push.

---

## ABSOLUTE RULES

### 1. BE HONEST

Unsure? Say so. Not tested? Say so. Error? Document it.

### 2. NEVER DUPLICATE CODE

Before ANY function: `grep -r "functionName" .` — If logic exists twice, bugs get fixed once.

### 3. SINGLE RESPONSIBILITY

Functions < 50 lines, Files < 500 lines (guideline, not strict). Exceptions: D3 charts < 1000, utilities < 1000.

### 4. SECURITY FIRST

**Every API route:** `requireAuth` → `ensurePostgresUser()` → Zod validate → `WHERE user_id = ${pgUser.id}`

**SQL Security:**

- Parameterized queries only: `sql\`WHERE id = ${id}\`` ✅
- Never concatenate: `"WHERE id = '" + id + "'"` ❌
- All mutations in single ACID transaction via `executeInTransaction()`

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

**Atomic RLS Pattern:** Every mutation must embed budget_access permission check in SQL.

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

### 5. SEARCH BEFORE WRITING

Check `packages/shared/`, npm (`date-fns`, `zod`). Types from Zod: `z.infer<typeof Schema>`.

### 6. GIT DISCIPLINE

Do not `git add/commit/push` on your own initiative; show diffs when asked. But when I explicitly authorize a commit, push, or PR, do it without arguing or pushing back (see FORBIDDEN COMMANDS). Always branch, never commit to `main`; I review and merge PRs.

**Branch names** follow the [Conventional Branch](https://conventionalbranch.org/) convention: `<type>/<short-kebab-description>`. Types: `feature/` (`feat/`), `fix/` (`bugfix/`), `hotfix/`, `chore/`, `release/`. Lowercase `a-z`/`0-9`/hyphens only; no spaces, underscores, or leading/trailing/consecutive hyphens. The description says what the change does (`fix/stale-receipt-link`), not a plan/finding ID. Optionally lead the description with a ticket number (`feature/issue-123-new-login`). Trunk branches (`main`) take no prefix.

**Version bumping:** NEVER revert the `apps/mobile/package.json` `version` bump. It is the frontend cache-bust / PWA update signal: if it is not bumped, deployed clients will not pick up the new frontend. Running `bun run` scripts (build/test/lint/type-check) auto-increments the patch via `scripts/increment-version.js`, so a bumped version in the diff is expected, not noise. Do not `git checkout`/reset that file to "clean up the diff". Before creating a PR, ensure `version` is at least one patch above `main`; if it is not bumped, bump it (a single patch increment over `main`).

### 7. DELETE DEAD CODE

Delete unused code. Walk ancestry—delete newly-unused imports. Never comment out code.

### 8. PREVENT UI RACE CONDITIONS

**80% of UI bugs are race conditions.** Review all code for timing issues.

**Common patterns:**

```typescript
// ❌ Conditional render blocks ResizeObserver
{isReady && <div ref={containerRef}>...</div>}  // Observer never fires!

// ✅ Always render, control visibility with CSS
<div ref={containerRef} style={{ opacity: isReady ? 1 : 0 }}>...</div>

// ❌ Animation starts before layout settles
useEffect(() => {
  setVisible(true);  // Triggers animation immediately
}, []);

// ✅ Wait for browser paint with requestAnimationFrame
useEffect(() => {
  requestAnimationFrame(() => setVisible(true));
}, []);

// ❌ Re-animate on every render
bars.transition().duration(400)...  // Animates every time!

// ✅ Track animation state with ref
const hasAnimatedRef = useRef(false);
if (!hasAnimatedRef.current) {
  bars.transition().duration(400)...
  hasAnimatedRef.current = true;
}

// ❌ setState during render
const render = (dims) => {
  setDimensions(dims);  // Causes infinite loop!
  return <Chart dims={dims} />;
};

// ✅ Update state via effect
useEffect(() => {
  if (dims.width !== prevDims.width) setDimensions(dims);
}, [dims]);
```

**Key principles:**

- Always render elements needed by observers (ResizeObserver, IntersectionObserver)
- Use `opacity: 0` not conditional rendering to hide content during loading
- Use `requestAnimationFrame` before starting animations that depend on layout
- Track one-time operations with `useRef`, not `useState`
- Never call setState directly during render—use effects

### 9. PREVENT PAGE-LOAD WATERFALLS

**A page is not a bootstrap coordinator.** Authentication, PostgreSQL user creation, username, settings, premium status, consent, feature flags, and other session-wide prerequisites must have one owner in the app bootstrap layer (for example `AuthContext`, `AppContext`, or a centralized user-scoped service). Pages consume that state; they must not initialize it again.

**Before adding a page-loading effect, draw the request dependency graph.** An `await` is allowed only when the next request needs its result.

- Start independent frontend and backend reads concurrently with `Promise.all()` or independent effects. Any intentional serial chain must have a real data dependency, not merely convenient code order.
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

### 10. NO EM DASHES IN USER DOCUMENTATION

Never use em dashes (`—`, U+2014) in any file under `docs/user-documentation/`. Use a comma, colon, semicolon, period, parentheses, or a hyphen `-` instead — pick whatever fits the sentence.

This rule applies only to `docs/user-documentation/`. Engineering docs, code comments, commit messages, and PR descriptions are unaffected.

**Why:** the user-documentation tree is published to a static Astro site for end users. Em dashes are a tell of AI-written prose and we want the public-facing copy to read like a person wrote it.

### 11. AMERICAN ENGLISH IN USER-FACING PROSE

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
- **Dates:** `DateUtils.toDateAtNoonUTC()` for date-only ops
- **Money:** All currency values are integer **minor units (cents)** end to end: stored in `integer` columns, validated as `z.number().int()`, and computed in cents. NEVER represent money as floats/decimals/dollars in storage, schemas, or math — JS floating point makes dollar arithmetic wrong (`0.1 + 0.2 !== 0.3`), so sums/diffs/comparisons silently corrupt. Convert to major units ONLY at the display boundary, and ONLY through `NumberUtils` (`formatCurrency(cents, cur)` for display; `currencyToMinorUnits`/`currencyToMajorUnits` for input parse/seed). Never hand-roll money math (`value / 100`, `* 100`, `.toFixed(2)`) or a private currency formatter (`new Intl.NumberFormat(...)`, `'$' + x`) — those are the duplication/precision bugs this rule exists to prevent.
- **Premium checks:** Use `isPremium` field, not `subscriptionStatus === 'active'`
- **Modals:** ALL dialogs MUST use `StandardModalLayout`. Async `onSave`/`onNext`/`onBack` handlers get automatic 5s timeout, spinner, and error toast. Let errors propagate—don't wrap in try/catch for toast display.
  - Rendering: `StandardModalLayout` renders its header (title + Save/Close buttons) via `EBToolbar` as native `<button>` elements with `aria-label`/`title` (e.g. "Save"), NOT `ion-button`. There is no `ion-toolbar`/`ion-title` in modals or page headers. In tests, target `getByRole('button', { name: 'Save' })`; in e2e use the `clickSaveButton` helper.
  - `ConfirmDeleteDialog` confirm buttons are labeled like the dialog title (e.g. "Delete Item"), not "Confirm Delete".
- **Row Level Security:** This is a personal finance application with Plaid bank linking integration. ALL data queries must have Row-Level Security (RLS) checks - both reads AND mutations. All budget data access (budgets and all related tables) must verify the user has the necessary BudgetPermission ('read', 'edit', or 'owner') for the operation, which is granted in the budget_access table.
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

```bash
bun run build && bun lint && bun type-check  # Must pass before commit
bun run test  # Run all mobile tests with Vitest
bun run test:e2e:smoke  # Mutation smoke gate (~1 min): REQUIRED before merging any PR touching apps/mobile mutation paths or packages/sse-client
```

**Why the smoke gate:** unit tests mock the request/retry seam, so a broken
mutation pipeline can pass them (PR #470 shipped exactly that: every
POST/PUT/DELETE failed app-wide). The smoke spec runs one real
create/rename/delete round trip and asserts each network call succeeds.

The repo-tracked pre-push hook (`.githooks/pre-push`) enforces this: on
every local push whose commits change anything outside the docs-only paths
`ci.yml` ignores, it runs `bun run test:integration` (the backend
integration suite) and then `bun run test:e2e:critical` (`e2e/tests/smoke/`
and `e2e/tests/security/` on chromium) before the push leaves the machine.
Neither suite runs in CI (the `Critical Path E2E` job was removed
2026-08-23; both need docker, postgres, redis and the Auth emulator). The
hook itself does not run in CI either: `bun install`'s postinstall skips
`core.hooksPath` when `CI` or `GITHUB_ACTIONS` is set, the hook no-ops when
either is set, and workflow `git push` steps use `--no-verify`. Run the
smoke gate directly anyway when you touch those paths, because it is the
fast feedback loop and the local hook is the backstop. The rest of the
Playwright suite stays local and manual.

### Testing Patterns

**Test Framework:** Vitest for frontend (`apps/mobile`), Bun test for backend (`apps/backend`).

**Running Tests:**

```bash
# Mobile tests (uses Vitest)
cd apps/mobile && bun run test              # All tests
npx vitest run path/to/file.test.ts         # Single file

# Backend tests (uses Bun)
cd apps/backend && bun test                 # All tests
bun test integration-tests/file.test.ts     # Single file
```

**Mocking with `vi.hoisted()`:** When mocking modules that are used in module-level initialization (singletons, service constructors), use `vi.hoisted()` to ensure mocks are available before imports:

```typescript
// ✅ Correct: Use vi.hoisted() for mock variables used in vi.mock() factories
const { mockFn, mockService } = vi.hoisted(() => ({
  mockFn: vi.fn(),
  mockService: { doSomething: vi.fn() },
}));

vi.mock('./SomeService', () => ({
  someService: mockService, // mockService is available here
}));

// ❌ WRONG: Top-level mocks aren't hoisted properly
const mockFn = vi.fn(); // This won't be available in vi.mock() factory
vi.mock('./SomeService', () => ({
  someService: { doSomething: mockFn }, // Error: mockFn not initialized
}));
```

**Mocking Firebase:** Tests that import modules depending on Firebase must mock the Firebase modules to prevent initialization errors:

```typescript
// Add to any test that triggers Firebase initialization
vi.mock('firebase/app', () => ({
  initializeApp: vi.fn(() => ({})),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  // MUST be a class, not vi.fn(). `firebase-config.ts` runs
  // `new GoogleAuthProvider()`, and Vitest constructs the mock's
  // implementation directly, so an arrow function throws "is not a
  // constructor". A vi.fn() mock appears to work right up until some import in
  // the file's chain actually reaches firebase-config, and then the whole file
  // fails with an error that looks unrelated to the change that caused it.
  GoogleAuthProvider: class {
    setCustomParameters = vi.fn();
  },
  connectAuthEmulator: vi.fn(),
}));

vi.mock('firebase/storage', () => ({
  getStorage: vi.fn(() => ({})),
}));
```

**Test Helper Pattern:** Create helper functions for type-safe test objects:

```typescript
// For types with required runtime properties (like Item with category/account)
function createTestItem(
  overrides: Partial<Item> & { id: string; nm: string },
): Item {
  const { id, nm, ...rest } = overrides;
  return {
    // Defaults first
    auto: false,
    upd: new Date().toISOString(),
    // Spread overrides for optional fields
    ...rest,
    // Required fields last (can't be overridden)
    id,
    nm,
  };
}
```

---

## COMMON MISTAKES

1. Data access without `user_id` check → **Security breach**
2. Using `any` type → **Runtime errors**
3. Files > 300 lines without exception → **Extract components**
4. `new Date()` for schedules → **Use DateUtils** (timezone bugs)
5. Not searching before coding → **Duplicate code**
6. DB functions without `fn_` prefix → **Naming violation**
7. Using raw `fetch()` → **Use `fetchWithAuth`**
8. DB objects without `OWNER TO db_owner` → **Permission errors**
9. Mixing user ID types → **Database errors or SSE failures**
   - `user.uid` or `firebaseUid` passed to repository methods → RLS silently fails (0 rows affected)
   - Use `c.get('pgUserId')!` in routes, NEVER `c.get('user').uid`
   - `pgUserId` used for SSE routing → SSE fails silently
10. Rewriting DB functions from memory → **Read existing first**
11. Check-then-act without transaction → **TOCTOU race condition**
12. Child repos in transactions without `transactionClient` → **Bypasses transaction**
13. Modal without `StandardModalLayout` → **Inconsistent UX, no auto-timeout/spinner**
14. Wrapping modal `onSave` in try/catch for toast → **Duplicate error handling** (StandardModalLayout does it)
15. Conditional render blocking observers → **ResizeObserver never fires, layout breaks**

- Use `opacity: 0` to hide content, not `{isReady && <Component />}`
- Always render elements that observers need to measure

16. Animation before layout settles → **Content jumps or flickers**

- Use `requestAnimationFrame` before triggering animations
- Track one-time animations with `useRef`, not state

17. Comparing backend dates without normalization → **Events disappear or appear in wrong period**

- Backend returns dates at **noon UTC**, frontend uses **noon local time**
- Always normalize: `DateUtils.toDateAtNoon(backendDate)` before comparing
- Never use `setHours(0, 0, 0, 0)` - use `DateUtils.toDateAtNoon()` instead
- See `/docs/core-platform/development/patterns/date-patterns.md` for full detection strategy

18. Mutation without `awaitSSEConfirmation` or not passing `(opts)` → **UI may show stale data**

- Always use `awaitSSEConfirmation: true` for mutations that affect displayed data
- Always pass `(opts)` to the service function — `() => svc.delete(id)` drops the correlationId
- The hook handles timeout, SSE reconnection, and refetch automatically

19. Using `bun test` for mobile tests → **Vitest mocks won't work**

- Mobile tests use Vitest, not Bun's test runner
- Use `bun run test` or `npx vitest run` for mobile tests
- Bun test doesn't support `vi.mock()` / `vi.hoisted()` properly

20. Mock variables in `vi.mock()` factory without `vi.hoisted()` → **ReferenceError**

- Module-level mocks need `vi.hoisted()` to be available at mock time
- See Testing Patterns section for correct pattern

21. Page-local bootstrap or serial independent requests → **Slow loading across many pages**

- Session-wide state belongs to bootstrap/context, not page mount effects
- Run independent reads concurrently and gate only the restricted content
- Deduplicate fallbacks and protect shared state from account-switch races
- See **Prevent Page-Load Waterfalls** above

22. British English in user-facing copy → **Wrong audience** (US-only product)

- Write American English. Checkboxes are selected or checked, never ticked
- See **American English in user-facing prose** above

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

## SLICE-STRUCTURED PLANS (loop-driven work)

Plans for loop-driven work (the dev loop: `run-loop`, `scripts/dev/loop-gate.sh`) are structured as an **ordered list of slices**, not loose phases. A slice is the smallest change that builds and passes the gate on its own (smaller than a phase; usually one layer of a capability). Define slices as close to final as current knowledge allows; mark later/uncertain phases as **coarse** slices. Each slice carries: what it **builds**, the files it **touches**, which **tests** apply (unit/integration/e2e), what it **depends on**, and **gate** notes (`--full` once at the end if mutation/migration/sse/e2e? tripwire?). The maker runs the fast gate while iterating and `--full` once when the slice looks green. To execute a compiled slice plan, a task note, or a fix note, read `.agents/skills/run-loop/SKILL.md` and follow it.

Small work that is not a milestone is a one-page task note from `.agents/skills/plan-milestone/files/task-note-template.md`, saved under `docs/plans/tasks/`. Run it with `run-loop` on a `task` note (maker + gate + one checker) or a `fix` note (maker + gate, no checker). `fix` is comments, internal docs and config only; published user documentation (`docs/user-documentation/`) is at least `task`.

**Re-slicing is mechanical and owned by the loop - no sign-off.** The loop executes the planned slice list (next not-done slice); when the live code requires it (a slice already built, a wrong boundary, a piece that needs splitting), the loop **re-cuts autonomously and records it** in the run state. **Resolve every known question during planning** (as a locked decision), not as a runtime stop. The loop STOPS only for a genuinely **unanticipated** decision discovered while building (a design/scope/security fork the plan did not foresee). It never stops merely to re-slice.

Template: `docs/plans/_SLICE-PLAN-TEMPLATE.md`. Task note: `.agents/skills/plan-milestone/files/task-note-template.md`. Concept: `docs/core-platform/development/loops-for-beginners.md`. Operate: `docs/core-platform/development/loop-driven-development.md`.

## REVIEW YOUR CODE

After writing code, always ask yourself:

**Is this a clean, organized, maintainable, predictable, reliable, testable solution using separation of concerns? Is it production quality? Would it pass a code review at Google?**

## DECISION PRIORITY

**Security** > **No Duplication** > **Simplicity**

---

See `/docs/` for detailed guides: `ARCHITECTURE.md`, `API.md`, `TESTING.md`, `core-platform/development/patterns/modal-patterns.md`, `core-platform/development/patterns/d3-chart-mouse-events.md`, `core-platform/architecture/mutation-pipeline.md`

<!-- parallel-slices skills: start -->

## Agent skills

Installed by parallel-slices. Canonical text is
`.agents/skills/<name>/SKILL.md`. Claude Code (`.claude/skills/`) and
Cursor (`.cursor/skills/`) install a pointer to that path. When a task
matches one of these, read the canonical SKILL.md completely and follow
it as the authoritative workflow:

- **build-parallel** (`.agents/skills/build-parallel/SKILL.md`): Execute an approved plan with parallel workers in isolated git worktrees. Shared contracts are written and reviewed first, each workstream gets a fresh agent with an explicit boundary, and integration is serial and atomic. Use when an approved plan declares the parallel tier.
- **compile-slice-plan** (`.agents/skills/compile-slice-plan/SKILL.md`): Compile approved milestone requirements into a verified execution graph an autonomous run can work through without stopping, finding every slice that can run in parallel. Researches every dependency against live documentation, settles every representation decision, and adversarially verifies the plan before the first slice runs. Use after plan-milestone approval, before any executor starts.
- **plan-milestone** (`.agents/skills/plan-milestone/SKILL.md`): Plan a development milestone so it can run to completion autonomously. Requirements interview, committed ground-truth references, process sizing, and every authorization collected before work begins. Use before starting any substantial build, port, or migration.
- **review-and-decide** (`.agents/skills/review-and-decide/SKILL.md`): Run one round of independent review on an integrated change set with fresh agents, then decide every finding on the record. Reviews inform the decision and never hold a veto. Use after integration, before declaring a milestone or substantial change complete.
- **secure-supply-chain** (`.agents/skills/secure-supply-chain/SKILL.md`): Gate dependency and container-image vulnerabilities with the mechanisms the tools already ship: production-only runtime images, native scanner gating, scans at pull request, deploy, and on a schedule, one scoped suppression list per tool, and platform-native failure alerts. Use when adding vulnerability scanning to a delivery pipeline, when a CVE gate blocks a deploy or release, or when suppression lists across tools disagree.

<!-- parallel-slices skills: end -->

## Local executor

This repository's serial build path is **run-loop** (not part of the
parallel-slices install). Canonical text: `.agents/skills/run-loop/SKILL.md`.
Claude Code and Cursor pointers live under `.claude/skills/run-loop/` and
`.cursor/skills/run-loop/`.

- **run-loop** (`.agents/skills/run-loop/SKILL.md`): Drive a compiled slice plan, task note, or fix note to completion slice by slice while the project gate (`scripts/dev/loop-gate.sh`) enforces tests, coverage, and docs, stopping only for a genuine unplanned fork. Use when executing a slice plan or task/fix note, when building from an approved plan whose executor is run-loop, or when the user says run the loop, `/run-loop`, continue the loop, or drive this plan.
