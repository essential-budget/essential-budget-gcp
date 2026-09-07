/**
 * Tests for `coverageExemptLines` - the diff-coverage gate's exemption for bun's
 * (V8) coverage false-negatives around multi-line tagged-template literals.
 *
 * The load-bearing assertion is the LAST test: a genuinely untested line (no
 * covered multi-line template above it) is STILL flagged, so the exemption never
 * masks a real coverage gap.
 *
 * Run: bun test scripts/dev/diff-coverage-check.test.ts (also run by diff-coverage.sh).
 */

import { describe, it, expect } from 'bun:test';
import {
  coverageExemptLines,
  isBranchFreeTemplateLine,
  isDeclarativeRouteShellLine,
  isGatedSourceFile,
  parseAddedLinesByFile,
  parseDiffByFile,
  reflowedLines,
  stripWhitespace,
  type FileDiff,
} from './diff-coverage-check';

describe('isGatedSourceFile', () => {
  it('gates workspace source and the evaluation harnesses the backend suite imports', () => {
    expect(isGatedSourceFile('apps/backend/src/services/receipts.ts')).toBe(
      true,
    );
    expect(isGatedSourceFile('apps/mobile/src/pages/Receipts.tsx')).toBe(true);
    expect(isGatedSourceFile('packages/shared/src/utils/money.ts')).toBe(true);
    // A harness under scripts/testing/ is imported by the backend unit suite,
    // so bun records it in apps/backend's lcov and it is gated with it. Before
    // this, a slice could rewrite the whole receipt golden runner and the
    // "every new line is tested" leg would report green about it.
    expect(
      isGatedSourceFile(
        'scripts/testing/receipt-golden/run-golden-receipts.ts',
      ),
    ).toBe(true);
    expect(
      isGatedSourceFile('scripts/testing/ai-model-benchmarks/run.ts'),
    ).toBe(true);
  });

  it('does not gate tests, generated files, or code no coverage run loads', () => {
    expect(
      isGatedSourceFile('apps/backend/src/services/__tests__/receipts.test.ts'),
    ).toBe(false);
    expect(isGatedSourceFile('apps/backend/src/db/types.generated.ts')).toBe(
      false,
    );
    expect(isGatedSourceFile('packages/shared/src/index.d.ts')).toBe(false);
    expect(
      isGatedSourceFile('scripts/testing/receipt-golden/harness.test.ts'),
    ).toBe(false);
    // The known blind spots. Gating them would mean "no coverage record" on
    // every edit, because no workspace test run loads them: this gate's own
    // tooling (self-tested by this file) and the app-local script libraries.
    expect(isGatedSourceFile('scripts/dev/diff-coverage-check.ts')).toBe(false);
    expect(isGatedSourceFile('apps/backend/scripts/lib/live-parse.ts')).toBe(
      false,
    );
    expect(isGatedSourceFile('apps/backend/migrations/133_x.sql')).toBe(false);
  });
});

describe('route-shell exemption (branch review A2)', () => {
  it('does NOT exempt a route tag line that carries logic', () => {
    for (const line of [
      '<PrivateRoute path={X} component={isAdmin ? A : B} />',
      '<PrivateRoute path={X} render={() => (ok ? <A/> : <B/>)} />',
      '<PrivateRoute path={X} render={() => flag && <A/>} />',
      '<Route path={X} render={() => { doThing(); return <A/>; }} />',
      '<PublicRoute path={X} component={a || b} />',
    ]) {
      expect(isDeclarativeRouteShellLine(line)).toBe(false);
    }
  });

  it('still exempts the branch-free forms this repo registers', () => {
    for (const line of [
      '<PrivateRoute',
      '<PrivateRoute exact path={ROUTES.USER_SUPPORT}',
      '<PublicRoute path={ROUTES.LOGIN} component={LoginPage} />',
    ]) {
      expect(isDeclarativeRouteShellLine(line)).toBe(true);
    }
  });
});

describe('coverageExemptLines', () => {
  it('exempts the close + trailing return + brace of an EXECUTED multi-line tagged template', () => {
    const src = [
      'async function f() {', //                    1
      '  const rows = await this.sqlClient`', //     2  template opens (tagged), executed
      '    SELECT * FROM t', //                      3
      '    WHERE x = 1', //                          4
      '  `;', //                                     5  template closes
      '  return rows.map(toX);', //                  6  bun false-negative
      '}', //                                        7  closing brace
    ];
    const cov = new Map<number, number>([
      [2, 1], // the await/tag line ran
      [6, 0], // bun wrongly reports 0
      [7, 0],
    ]);
    const exempt = coverageExemptLines(src, cov);
    expect(exempt.has(5)).toBe(true); // close line
    expect(exempt.has(6)).toBe(true); // return continuation
    expect(exempt.has(7)).toBe(true); // brace (Rule 2)
  });

  it('exempts a `.then(...)` continuation on the template close line', () => {
    const src = [
      '  return this.sqlClient`', //   1  tagged open, executed
      '    SELECT 1', //               2
      '  `.then((r) => r.map(toX));', // 3  close + continuation on one line
      '}', //                          4
    ];
    const cov = new Map<number, number>([
      [1, 1],
      [3, 0],
    ]);
    const exempt = coverageExemptLines(src, cov);
    expect(exempt.has(3)).toBe(true);
  });

  it('exempts branch-free MIDDLE lines of an EXECUTED template that V8 zeroes', () => {
    // Observed on history.repository.ts: within ONE executed sql template V8
    // credited some `${...}` lines and zeroed others (plain-text SQL lines and
    // a bare-identifier interpolation). Those middles provably ran with the
    // tag call, so they are exempt; the map()-bearing line keeps its own DA.
    const src = [
      '  await this.sqlClient`', //                          1 covered open
      '    INSERT INTO t (a, b, c)', //                      2 text, DA:0
      '    SELECT unnest(${rows.map((r) => r.id)}::uuid[])', // 3 call interp (has own DA)
      '    WHERE x = ${budgetId}::uuid', //                  4 simple interp, DA:0
      '      AND y IS NOT NULL', //                          5 text, DA:0
      '    ON CONFLICT DO NOTHING', //                       6 text, DA:0
      '  `;', //                                             7 close
    ];
    const cov = new Map<number, number>([
      [1, 3],
      [2, 0],
      [3, 5],
      [4, 0],
      [5, 0],
      [6, 0],
    ]);
    const exempt = coverageExemptLines(src, cov);
    expect(exempt.has(2)).toBe(true);
    expect(exempt.has(4)).toBe(true);
    expect(exempt.has(5)).toBe(true);
    expect(exempt.has(6)).toBe(true);
    // The call-bearing interpolation line is NOT exempted: it must earn its
    // own DA (V8 attributes the closure execution to it).
    expect(exempt.has(3)).toBe(false);
  });

  it('does NOT exempt a middle line with a TERNARY/nested-template interpolation', () => {
    const src = [
      '  await this.sqlClient`', //                            1 covered open
      '    SELECT 1', //                                       2
      '    ${flag ? this.sqlClient`AND a = 1` : this.sqlClient``}', // 3 branch arm
      '  `;', //                                               4 close
    ];
    const cov = new Map<number, number>([
      [1, 2],
      [3, 0], // the arm never ran - a REAL gap
    ]);
    const exempt = coverageExemptLines(src, cov);
    expect(exempt.has(2)).toBe(true); // plain text middle
    expect(exempt.has(3)).toBe(false); // the branch line stays flagged
  });

  it('does NOT exempt middle lines of a template that never executed', () => {
    const src = [
      '  const rows = await this.sqlClient`', // 1 open NOT covered
      '    SELECT 1', //                         2
      '    WHERE x = ${budgetId}', //            3
      '  `;', //                                 4
    ];
    const cov = new Map<number, number>([
      [1, 0],
      [2, 0],
      [3, 0],
    ]);
    const exempt = coverageExemptLines(src, cov);
    expect(exempt.has(2)).toBe(false);
    expect(exempt.has(3)).toBe(false);
  });

  it('does NOT exempt the continuation when the template never executed', () => {
    const src = [
      '  const rows = await this.sqlClient`', // 1  open NOT covered (method never ran)
      '    SELECT 1', //                         2
      '  `;', //                                 3
      '  return rows.map(toX);', //              4
    ];
    const cov = new Map<number, number>([
      [1, 0],
      [4, 0],
    ]);
    const exempt = coverageExemptLines(src, cov);
    expect(exempt.has(4)).toBe(false); // cannot prove it ran -> stays flagged
  });

  it('exempts the return when the backtick sits on a continuation line but the statement START is covered (generic-typed sqlClient)', () => {
    // `this.sqlClient<Generic>` puts the backtick on a continuation line; bun
    // (and lcov SF-path merging) can leave that backtick line DA:0/undefined
    // while the `const ... await` statement start is covered. The template still
    // provably executed, so the return after the close is bun's false-negative.
    const src = [
      'async function f() {', //                       1
      '    const rows = await this.sqlClient<', //      2  statement START (covered)
      '      Array<{ a: string }>', //                  3  continuation
      '    >`', //                                      4  backtick OPENS here (DA undefined)
      '      SELECT 1', //                              5
      '    `;', //                                      6  close
      '    return rows.map(toX);', //                   7  bun false-negative
      '}', //                                           8
    ];
    const cov = new Map<number, number>([
      [2, 250], // the await/assignment ran
      // line 4 (the backtick continuation) intentionally absent -> undefined
      [7, 0],
      [8, 0],
    ]);
    const exempt = coverageExemptLines(src, cov);
    expect(exempt.has(6)).toBe(true); // close
    expect(exempt.has(7)).toBe(true); // return continuation, via the covered lead-in
  });

  it('does NOT exempt the return when the WHOLE template statement lead-in is uncovered (safety)', () => {
    // Same continuation-backtick shape, but NOTHING in the statement lead-in ran.
    // The lead-in walk must not invent coverage -> the return stays flagged.
    const src = [
      'async function f() {', //                       1
      '    const rows = await this.sqlClient<', //      2  statement START (NOT covered)
      '      Array<{ a: string }>', //                  3
      '    >`', //                                      4  backtick opens
      '      SELECT 1', //                              5
      '    `;', //                                      6  close
      '    return rows.map(toX);', //                   7  must stay flagged
      '}', //                                           8
    ];
    const cov = new Map<number, number>([
      [2, 0],
      [7, 0],
    ]);
    const exempt = coverageExemptLines(src, cov);
    expect(exempt.has(7)).toBe(false); // cannot prove it ran -> stays flagged
  });

  it('lead-in walk stops at a prior statement boundary (does not borrow unrelated coverage)', () => {
    // The covered line above is a DIFFERENT, already-terminated statement (ends
    // with `;`), so it must NOT make an uncovered template's return exempt.
    const src = [
      '  doSomethingCovered();', //               1  a separate, covered statement
      '  const rows = await sql<', //             2  this template stmt start NOT covered
      '    Row[]', //                             3
      '  >`', //                                  4  backtick opens
      '    SELECT 1', //                          5
      '  `;', //                                  6  close
      '  return rows.map(toX);', //               7  must stay flagged
    ];
    const cov = new Map<number, number>([
      [1, 5], // the unrelated prior statement ran
      [2, 0], // the template's own statement did NOT
      [7, 0],
    ]);
    expect(coverageExemptLines(src, cov).has(7)).toBe(false);
  });

  it('does NOT exempt a BRANCH continuation after a template', () => {
    const src = [
      '  const x = await sql`', // 1 covered
      '    SELECT 1', //           2
      '  `;', //                   3
      '  if (!x) return null;', // 4 branch -> the null path must stay covered
    ];
    const cov = new Map<number, number>([
      [1, 1],
      [4, 0],
    ]);
    expect(coverageExemptLines(src, cov).has(4)).toBe(false);
  });

  it('does NOT exempt after an UNTAGGED multi-line template (not the bun-bug shape)', () => {
    const src = [
      '  const s = `', //  1 untagged (space before backtick)
      '    multi', //      2
      '  `;', //           3
      '  return s;', //    4
    ];
    const cov = new Map<number, number>([
      [1, 1],
      [4, 0],
    ]);
    expect(coverageExemptLines(src, cov).has(4)).toBe(false);
  });

  it('does NOT exempt an untested line whose backtick is inside a STRING (the proven hole)', () => {
    const src = [
      'function h() {', //                1
      '  const x = compute("end`");', //  2  untested; the backtick is string content
      '  return x;', //                   3  untested
      '}', //                             4
    ];
    const cov = new Map<number, number>([
      [2, 0],
      [3, 0],
    ]);
    const exempt = coverageExemptLines(src, cov);
    expect(exempt.has(2)).toBe(false);
    expect(exempt.has(3)).toBe(false);
  });

  it('does NOT exempt an untested line whose backtick is inside a COMMENT', () => {
    const src = [
      'function k() {', //                      1
      '  doUntested(); // see `sql` helper', // 2  untested; backtick in a comment
      '}', //                                   3
    ];
    const cov = new Map<number, number>([[2, 0]]);
    expect(coverageExemptLines(src, cov).has(2)).toBe(false);
  });

  it('after a real covered template, exempts ONLY a `return` on close+1, not other statements', () => {
    const src = [
      '  const rows = await this.sqlClient`', // 1 covered template open
      '    SELECT 1', //                         2
      '  `;', //                                 3 close
      '  const x = compute("oops`");', //        4 close+1 but NOT a return (backtick in string)
      '  return x;', //                          5 a return, but close+2 (not the continuation)
    ];
    const cov = new Map<number, number>([
      [1, 1],
      [4, 0],
      [5, 0],
    ]);
    const exempt = coverageExemptLines(src, cov);
    expect(exempt.has(4)).toBe(false); // not a `return` -> stays flagged
    expect(exempt.has(5)).toBe(false); // not close+1 -> stays flagged
  });

  it('exempts a `return` after an EXECUTED await-call statement (Rule 1b)', () => {
    // bun records DA:0 for the return after an `await foo(...)` statement even
    // though the await line ran (no branch between them -> it provably reached).
    const src = [
      'async function f() {', //                          1
      '    const action = row.inserted ? "c" : "u";', //  2
      '    await this.publish(action, x, y, row);', //     3  await statement, covered
      '    return toMapping(row);', //                     4  bun false-negative
      '}', //                                              5
    ];
    const cov = new Map<number, number>([
      [2, 51],
      [3, 68], // the await ran
      [4, 0], // bun wrongly reports 0
      [5, 0],
    ]);
    const exempt = coverageExemptLines(src, cov);
    expect(exempt.has(4)).toBe(true); // return after the covered await
  });

  it('does NOT exempt the return when the await statement is UNcovered (Rule 1b safety)', () => {
    const src = [
      'async function f() {', //                  1
      '    await this.publish(a, b, c, row);', //  2  await NOT covered (never ran)
      '    return toMapping(row);', //             3  must stay flagged
      '}', //                                      4
    ];
    const cov = new Map<number, number>([
      [2, 0],
      [3, 0],
    ]);
    expect(coverageExemptLines(src, cov).has(3)).toBe(false);
  });

  it('does NOT exempt a return after an `if (await ...)` branch (Rule 1b safety)', () => {
    // An await inside a CONDITION is a branch, not a fall-through statement, so the
    // return after it is a real branch outcome that must stay covered.
    const src = [
      'async function f() {', //              1
      '    if (await guard(x)) return a;', // 2  branch condition, covered
      '    return b;', //                     3  a different branch outcome
      '}', //                                 4
    ];
    const cov = new Map<number, number>([
      [2, 5],
      [3, 0], // the else-fallthrough return genuinely never ran
    ]);
    // Line 2 is `if (await ...)`, not a bare `await ...;` statement, so Rule 1b
    // must NOT fire for line 3.
    expect(coverageExemptLines(src, cov).has(3)).toBe(false);
  });

  it('STILL flags a genuinely untested line (the safety guarantee)', () => {
    const src = [
      'function g() {', //        1
      '  doUntestedThing();', //  2  real gap (untested call)
      '  return 42;', //          3  real gap (untested return, no template)
      '}', //                     4
    ];
    const cov = new Map<number, number>([
      [2, 0],
      [3, 0],
    ]);
    const exempt = coverageExemptLines(src, cov);
    expect(exempt.has(2)).toBe(false); // untested call NOT exempted
    expect(exempt.has(3)).toBe(false); // untested return NOT exempted
    expect(exempt.has(4)).toBe(true); // only the structural brace is exempt
  });
});

/**
 * `isDeclarativeRouteShellLine` - the exemption for a top-level router/tabs container
 * that no Vitest test can load (it eagerly pulls the whole feature stack + Ionic's
 * router), so its route wiring is verified by e2e, not unit coverage. The container
 * is exempt from the "no coverage data" failure ONLY when EVERY changed code line
 * qualifies; the safety guarantee (last tests) is that any real-logic line does NOT
 * qualify, so such a file still fails until it is tested or its logic is extracted.
 */
describe('isDeclarativeRouteShellLine', () => {
  it('accepts the exact wiring lines the recipe slice added to TabsContainer', () => {
    // These are the changed code lines from TabsContainer.tsx (slice 4.4b).
    const wiring = [
      "const RecipesPage = lazy(() => import('@/features/shopping/pages/RecipesPage'));",
      'const RecipeDetailPage = lazy(',
      "  () => import('@/features/shopping/pages/RecipeDetailPage'),",
      ');',
      "import { selectedTabForPath } from './selectedTab';",
      '  const selectedTab = selectedTabForPath(location.pathname);',
      '          <Route',
      '            exact',
      '            path={ROUTES.BUDGET_TRACKER_RECIPE_DETAIL}',
      '            render={() => (',
      '              <Suspense fallback={<DelayedSpinner delay={0} />}>',
      '                <RecipeDetailPage />',
      '              </Suspense>',
      '            )}',
      '          />',
    ];
    for (const line of wiring) {
      expect(isDeclarativeRouteShellLine(line)).toBe(true);
    }
  });

  it('accepts <Redirect>, side-effect imports, blank/comment lines, and bare closers', () => {
    expect(isDeclarativeRouteShellLine('          <Redirect')).toBe(true);
    expect(isDeclarativeRouteShellLine("import './TabsContainer.scss';")).toBe(
      true,
    );
    expect(isDeclarativeRouteShellLine('  // a comment-only line')).toBe(true);
    expect(isDeclarativeRouteShellLine('')).toBe(true);
    expect(isDeclarativeRouteShellLine('  </Switch>')).toBe(true);
    expect(isDeclarativeRouteShellLine('        ),')).toBe(true);
  });

  it("accepts the app router's auth-guarded route registrations", () => {
    // App.tsx registers every signed-in page through PrivateRoute, the repo's
    // own guard around <Route> (core/route-guards/PrivateRoute.tsx, which is
    // itself coverage-gated). Its registrations are the same branch-free
    // wiring as a plain <Route>, so a slice that only adds a route to the
    // shell is not failed for "no test loaded App.tsx".
    const wiring = [
      '          <PrivateRoute',
      '            exact',
      '            path={ROUTES.USER_SUPPORT}',
      '            render={() => (',
      '              <SupportRouteGate>',
      '                <Suspense fallback={<DelayedSpinner delay={0} />}>',
      '                  <AppHeaderProvider>',
      '                    <SupportPage />',
      '                  </AppHeaderProvider>',
      '                </Suspense>',
      '              </SupportRouteGate>',
      '            )}',
      '          />',
    ];
    for (const line of wiring) {
      expect(isDeclarativeRouteShellLine(line)).toBe(true);
    }
    // The guard's own logic is never exempt: a decision inside PrivateRoute (or
    // any component) still has to be tested.
    expect(
      isDeclarativeRouteShellLine(
        '  if (state === "off") return <Redirect />;',
      ),
    ).toBe(false);
    expect(
      isDeclarativeRouteShellLine('        <PrivateRouteThing value={x} />'),
    ).toBe(false);
  });

  it('accepts a bare PascalCase opener (provider / router composition), not one with attributes', () => {
    expect(
      isDeclarativeRouteShellLine('          <DiscardDialogProvider>'),
    ).toBe(true);
    expect(isDeclarativeRouteShellLine('      <IonReactRouter>')).toBe(true);
    expect(
      isDeclarativeRouteShellLine(
        '  <ThemeContext.Provider value={themeContextValue}>',
      ),
    ).toBe(false);
    expect(isDeclarativeRouteShellLine('        <div')).toBe(false);
    expect(
      isDeclarativeRouteShellLine(
        "          className={darkClasses.join(' ')}",
      ),
    ).toBe(false);
  });

  it('does NOT accept a branch (the safety guarantee)', () => {
    expect(
      isDeclarativeRouteShellLine('  if (loadingState === "loading") {'),
    ).toBe(false);
    expect(
      isDeclarativeRouteShellLine('    return <DelayedSpinner delay={0} />;'),
    ).toBe(false);
  });

  it('does NOT accept a setState / effect / handler body line', () => {
    expect(isDeclarativeRouteShellLine('    setLoadingState("ready");')).toBe(
      false,
    );
    expect(
      isDeclarativeRouteShellLine(
        '    history.push(url.replace(":budgetId", budgetId));',
      ),
    ).toBe(false);
    expect(
      isDeclarativeRouteShellLine(
        '  const [state, setState] = useState(false);',
      ),
    ).toBe(false);
  });

  it('does NOT accept a delegation whose RHS computes (operator or nested call)', () => {
    // The whole point of the bare-delegation rule is that the logic lives in the
    // imported helper (itself coverage-gated). A computed RHS hides logic -> stays gated.
    expect(isDeclarativeRouteShellLine('  const tab = a ? b : c;')).toBe(false);
    expect(isDeclarativeRouteShellLine('  const x = compute(a) + 1;')).toBe(
      false,
    );
    expect(isDeclarativeRouteShellLine('  const y = f(g(z));')).toBe(false);
    expect(isDeclarativeRouteShellLine('  const z = a && b;')).toBe(false);
    expect(isDeclarativeRouteShellLine('  const ok = price > 10;')).toBe(false);
  });

  it('does NOT accept a real-but-untested function call statement', () => {
    expect(isDeclarativeRouteShellLine('  doUntestedThing();')).toBe(false);
    expect(
      isDeclarativeRouteShellLine('  trackEvent("opened", payload);'),
    ).toBe(false);
  });

  it('accepts a branch-free Hono server route registration (opener + bare args)', () => {
    // The opener forms.
    expect(isDeclarativeRouteShellLine('budgetSharingRoutes.get(')).toBe(true);
    expect(isDeclarativeRouteShellLine('app.post(')).toBe(true);
    expect(isDeclarativeRouteShellLine("app.route('/api', sub);")).toBe(false); // single-line w/ identifier arg -> not the opener form
    expect(isDeclarativeRouteShellLine('recipesApp.use(')).toBe(true);
    // The argument lines, each ending in a comma.
    expect(isDeclarativeRouteShellLine("  '/:id/assignable-members',")).toBe(
      true,
    );
    expect(isDeclarativeRouteShellLine('  requireAuth,')).toBe(true);
    expect(isDeclarativeRouteShellLine('  getAssignableMembersHandler,')).toBe(
      true,
    );
    expect(isDeclarativeRouteShellLine("  requireBudgetAccess('edit'),")).toBe(
      true,
    );
  });

  it('does NOT accept a route registration that hides logic (the safety guarantee)', () => {
    // An inline arrow handler on the registration line is real, untested logic.
    expect(isDeclarativeRouteShellLine("app.get('/x', (c) => {")).toBe(false);
    // A guard call whose arg is an IDENTIFIER (could be a computed permission),
    // not a bare literal, stays gated.
    expect(isDeclarativeRouteShellLine('  requireBudgetAccess(perm),')).toBe(
      false,
    );
    // A bare identifier WITHOUT a trailing comma is a statement, not a call arg,
    // so it must stay gated (a no-op expression statement still needs a test).
    expect(isDeclarativeRouteShellLine('  someBareStatement;')).toBe(false);
    expect(isDeclarativeRouteShellLine('  doWork()')).toBe(false);
  });
});

/**
 * `parseAddedLinesByFile` - the rename-aware changed-line parser. The gate used
 * to diff each file by pathspec, which broke `git mv` rename pairing and marked
 * EVERY line of a renamed file as added (demanding full-file coverage for a
 * mechanical rename). The safety guarantee (asserted below) is that genuinely
 * added/edited lines - including ones inside a renamed file - are STILL
 * reported, so real gaps keep failing.
 */
describe('parseAddedLinesByFile', () => {
  it('reports only the genuinely edited lines of a renamed file (rename-aware)', () => {
    const diff = [
      'diff --git a/src/OldName.ts b/src/NewName.ts',
      'similarity index 92%',
      'rename from src/OldName.ts',
      'rename to src/NewName.ts',
      'index 1111111..2222222 100644',
      '--- a/src/OldName.ts',
      '+++ b/src/NewName.ts',
      '@@ -10 +10 @@ export class NewName {',
      '-  oldMember(): void {',
      '+  newMember(): void {',
      '@@ -25,0 +26,2 @@ export class NewName {',
      '+  addedLineOne();',
      '+  addedLineTwo();',
    ].join('\n');
    const parsed = parseAddedLinesByFile(diff);
    // SAFETY: the edited + added lines in the renamed file are still reported.
    expect(parsed.get('src/NewName.ts')).toEqual(new Set([10, 26, 27]));
    // The unchanged remainder of the renamed file is NOT reported.
    expect(parsed.get('src/NewName.ts')!.size).toBe(3);
    expect(parsed.has('src/OldName.ts')).toBe(false);
  });

  it('reports nothing for a pure rename (100% similarity, no hunks)', () => {
    const diff = [
      'diff --git a/src/OldName.ts b/src/NewName.ts',
      'similarity index 100%',
      'rename from src/OldName.ts',
      'rename to src/NewName.ts',
    ].join('\n');
    expect(parseAddedLinesByFile(diff).size).toBe(0);
  });

  it('reports every line of a NEW file and nothing for a DELETED file', () => {
    const diff = [
      'diff --git a/src/Fresh.ts b/src/Fresh.ts',
      'new file mode 100644',
      'index 0000000..3333333',
      '--- /dev/null',
      '+++ b/src/Fresh.ts',
      '@@ -0,0 +1,3 @@',
      '+line one',
      '+line two',
      '+line three',
      'diff --git a/src/Gone.ts b/src/Gone.ts',
      'deleted file mode 100644',
      'index 4444444..0000000',
      '--- a/src/Gone.ts',
      '+++ /dev/null',
      '@@ -1,2 +0,0 @@',
      '-old line one',
      '-old line two',
    ].join('\n');
    const parsed = parseAddedLinesByFile(diff);
    expect(parsed.get('src/Fresh.ts')).toEqual(new Set([1, 2, 3]));
    expect(parsed.has('src/Gone.ts')).toBe(false);
  });

  it('keys hunks to the right file across a multi-file diff (plain modifications)', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 1..2 100644',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -5,0 +6 @@',
      '+inserted into a',
      'diff --git a/src/b.ts b/src/b.ts',
      'index 3..4 100644',
      '--- a/src/b.ts',
      '+++ b/src/b.ts',
      '@@ -1 +1,2 @@',
      '-replaced',
      '+replacement line',
      '+second line',
    ].join('\n');
    const parsed = parseAddedLinesByFile(diff);
    expect(parsed.get('src/a.ts')).toEqual(new Set([6]));
    expect(parsed.get('src/b.ts')).toEqual(new Set([1, 2]));
  });
});

describe('isBranchFreeTemplateLine', () => {
  it('accepts plain SQL text and bare identifier / member-path interpolations', () => {
    expect(isBranchFreeTemplateLine('    AND ba.accepted_at IS NOT NULL')).toBe(
      true,
    );
    expect(
      isBranchFreeTemplateLine(
        '    AND ba.shared_with_user_id = ${pgUserId}::uuid',
      ),
    ).toBe(true);
    expect(isBranchFreeTemplateLine('    WHERE x = ${t.date}')).toBe(true);
    expect(isBranchFreeTemplateLine('    ON CONFLICT DO NOTHING')).toBe(true);
  });

  it('rejects interpolations that can hide unexecuted code', () => {
    // A call - its execution must be proven by its own DA record.
    expect(
      isBranchFreeTemplateLine('    unnest(${rows.map((r) => r.id)}::uuid[])'),
    ).toBe(false);
    // A ternary / nested-template branch arm.
    expect(
      isBranchFreeTemplateLine('    ${flag ? sql`AND a = 1` : sql``}'),
    ).toBe(false);
    // An interpolation spanning lines (unbalanced on this line).
    expect(isBranchFreeTemplateLine('    ${someExpr(')).toBe(false);
  });
});

/**
 * `reflowedLines` - formatter moves are not new code. A provider wrapped around
 * the app root re-indents thirty lines and prettier re-wraps the one that no
 * longer fits; none of that is something a test could newly exercise. Code
 * that moved to another place in the file is NOT a formatter move.
 */
describe('reflowedLines', () => {
  const PORTAL = `<div id="portal-root" className={darkClasses.join(' ')} />`;
  const FILE = 'apps/mobile/src/core/features/app/App.tsx';
  const diff = [
    `--- a/${FILE}`,
    `+++ b/${FILE}`,
    '@@ -893,3 +898,7 @@',
    '-          <PlatformIconProvider>',
    '-            <AuthProvider>',
    `-                      ${PORTAL}`,
    '+          <DiscardDialogProvider>',
    '+            <PlatformIconProvider>',
    '+              <AuthProvider>',
    '+                        <div',
    '+                          id="portal-root"',
    "+                          className={darkClasses.join(' ')}",
    '+                        />',
  ].join('\n');

  it('parses added text by new line number and removed text stripped, per hunk and new path', () => {
    const file = parseDiffByFile(diff).get(FILE)!;
    expect([...file.added.keys()]).toEqual([898, 899, 900, 901, 902, 903, 904]);
    expect(file.added.get(898)).toBe('          <DiscardDialogProvider>');
    expect(file.hunks).toHaveLength(1);
    expect(file.hunks[0].removed).toEqual([
      '<PlatformIconProvider>',
      '<AuthProvider>',
      stripWhitespace(PORTAL),
    ]);
    // The old-path header is not a removed line.
    expect(file.hunks[0].removed.some((r) => r.startsWith('a/'))).toBe(false);
    // parseAddedLinesByFile still reports every added line; filtering is the caller's.
    expect(parseAddedLinesByFile(diff).get(FILE)!.size).toBe(7);
  });

  it('drops a re-indented line and a prettier re-wrap, keeps the genuinely new opener', () => {
    const reflow = reflowedLines(parseDiffByFile(diff).get(FILE)!);
    // 899/900 re-indented; 901-904 are PORTAL split over four lines.
    expect([...reflow].sort((a, b) => a - b)).toEqual([
      899, 900, 901, 902, 903, 904,
    ]);
    expect(reflow.has(898)).toBe(false);
  });

  it('drops a collapse too: one added line equal to the join of consecutive removed lines', () => {
    const collapse = [
      `--- a/${FILE}`,
      `+++ b/${FILE}`,
      '@@ -10,3 +10,1 @@',
      '-  <Foo',
      '-    a="1"',
      '-  />',
      '+  <Foo a="1" />',
    ].join('\n');
    const reflow = reflowedLines(parseDiffByFile(collapse).get(FILE)!);
    expect([...reflow]).toEqual([10]);
  });

  it('keeps an edited line: a changed identifier inside a re-wrapped run breaks the equality', () => {
    const edited = diff.replace(
      "className={darkClasses.join(' ')}",
      "className={otherClasses.join(' ')}",
    );
    const reflow = reflowedLines(parseDiffByFile(edited).get(FILE)!);
    for (const ln of [901, 902, 903, 904]) expect(reflow.has(ln)).toBe(false);
    expect(reflow.has(899)).toBe(true);
  });

  it('keeps whitespace inside string literals: join(" ") to join("") is an edit, not a move', () => {
    expect(stripWhitespace("  return classes.join(' ');")).toBe(
      "returnclasses.join(' ');",
    );
    expect(stripWhitespace("return classes.join(' ');")).not.toBe(
      stripWhitespace("return classes.join('');"),
    );
    expect(stripWhitespace(`const s = "Sign in";`)).not.toBe(
      stripWhitespace(`const s = "Signin";`),
    );
    const quotes = [
      `--- a/${FILE}`,
      `+++ b/${FILE}`,
      '@@ -5,1 +5,1 @@',
      "-  return classes.join(' ');",
      "+  return classes.join('');",
    ].join('\n');
    expect(reflowedLines(parseDiffByFile(quotes).get(FILE)!).size).toBe(0);
  });

  it('is scoped to the hunk: a line deleted in one place and re-added in another stays gated', () => {
    const moved = [
      `--- a/${FILE}`,
      `+++ b/${FILE}`,
      '@@ -10,1 +10,0 @@',
      '-  setIsDeleting(false);',
      '@@ -300,0 +300,3 @@',
      '+function cleanup() {',
      '+  setIsDeleting(false);',
      '+}',
    ].join('\n');
    const file = parseDiffByFile(moved).get(FILE)!;
    expect(file.hunks).toHaveLength(2);
    expect(reflowedLines(file).size).toBe(0);
  });

  it('pins the known limit: a statement wrapped in a new if INSIDE one hunk pairs, the if line stays gated', () => {
    const wrapped = [
      `--- a/${FILE}`,
      `+++ b/${FILE}`,
      '@@ -10,1 +10,3 @@',
      '-  foo();',
      '+  if (cond) {',
      '+    foo();',
      '+  }',
    ].join('\n');
    const reflow = reflowedLines(parseDiffByFile(wrapped).get(FILE)!);
    expect([...reflow]).toEqual([11]);
  });

  it('never stitches unrelated lines: a partial match stays gated, and blanks never match alone', () => {
    const partial: FileDiff = {
      added: new Map(),
      hunks: [
        {
          added: new Map<number, string>([
            [10, 'const total ='],
            [11, '  a + c;'],
            [12, ''],
          ]),
          removed: [stripWhitespace('const total = a + b;')],
        },
      ],
    };
    expect(reflowedLines(partial).size).toBe(0);
    const blank: FileDiff = {
      added: new Map(),
      hunks: [{ added: new Map([[1, '   ']]), removed: [''] }],
    };
    expect(reflowedLines(blank).size).toBe(0);
  });
});
