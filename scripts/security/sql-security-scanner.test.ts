/**
 * sql-security-scanner.test.ts - proves the SQL scanner still catches what it
 * claims to catch, and still does NOT flag correctly scoped queries.
 *
 * The scanner runs first in `verify.sh`, so it gates every commit and the whole
 * loop gate. It had no test of its own until 2026-07-31, and that is exactly
 * how defect D-024 survived: `extractTableReferences` read the table alias from
 * `node.alias.name`, but `pgsql-ast-parser` puts it at `node.name.alias`, so
 * EVERY aliased table silently fell back to its own name. A query filtering
 * `c.budget_id` was reported as an RLS bypass, and the gate went red on a
 * correctly scoped query for weeks.
 *
 * The pair that matters is both directions at once. A scanner that stops
 * flagging is a rotted gate that reads as green; a scanner that flags valid
 * code trains everyone to ignore it. Each case below is written as a fixture
 * file in a temp directory and scanned end to end through the real CLI, so the
 * test exercises extraction, parsing, alias resolution and reporting together
 * rather than a hand-built AST.
 *
 * Runner: bun test (see the self-test hook in verify.sh).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const SCANNER = join(import.meta.dir, 'sql-security-scanner.ts');
/**
 * Fixtures live under `$HOME/.cache/my-eb-app/`, NOT under `os.tmpdir()`.
 * Under bun 1.3.14 on macOS, ts-morph's `addSourceFilesAtPaths` blocks
 * forever (0% CPU) on any directory under `/private` (`/var/folders/...`,
 * where `os.tmpdir()` points, and `/private/tmp`), while the same call
 * returns in milliseconds under node, or under bun for a path under `$HOME`
 * or `/Users/Shared`. Every case here then hit its 5 s timeout and the gate's
 * G1 leg read red for a scanner that was fine (2026-09-05, the admin-scaffold
 * C0 run). The repository's own `node_modules/.cache/` is not an option: the
 * scanner's globs skip `node_modules` (ts-morph's default), so the
 * "still flagged" cases would fail for the opposite reason. `$HOME/.cache` is
 * the XDG convention for tool scratch and is writable on the CI runner too.
 */
const FIXTURE_PARENT = join(homedir(), '.cache', 'my-eb-app');
let root: string;
let seq = 0;

beforeAll(() => {
  mkdirSync(FIXTURE_PARENT, { recursive: true });
  root = mkdtempSync(join(FIXTURE_PARENT, 'sql-scanner-test-'));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

interface ScanResult {
  exitCode: number;
  output: string;
}

/**
 * Write `source` as the only file in a fresh directory and scan it. Each case
 * gets its own directory so one fixture's findings can never leak into
 * another's assertions.
 */
async function scan(source: string): Promise<ScanResult> {
  const dir = join(root, `case-${++seq}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'repository.ts'), source);
  const proc = Bun.spawn(['bun', SCANNER, dir], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, output: `${stdout}${stderr}` };
}

const CLEAN = '✅ No security vulnerabilities found!';

describe('alias resolution (defect D-024)', () => {
  test('an ALIASED budget-scoped table filtered by its alias is not flagged', async () => {
    // The exact shape that used to be a false HIGH: `FROM categories c` with
    // the filter written `c.budget_id`, which is the only way to qualify a
    // column once the table carries an alias.
    const { exitCode, output } = await scan(`
      export async function findParent(sql: any, id: string, budgetId: string) {
        const [parent] = await sql\`
          SELECT c.type FROM categories c
          WHERE c.id = \${id}
            AND c.budget_id = \${budgetId}
        \`;
        return parent;
      }
    `);
    expect(output).toContain(CLEAN);
    expect(exitCode).toBe(0);
  });

  test('an UNALIASED budget-scoped table filtered by table name is not flagged', async () => {
    // The other half of the alias set: without an alias the bare table name is
    // the valid qualifier, and it must keep matching.
    const { exitCode, output } = await scan(`
      export async function findChildren(sql: any, id: string, budgetId: string) {
        return await sql\`
          SELECT * FROM categories
          WHERE categories.parent_id = \${id}
            AND categories.budget_id = \${budgetId}
        \`;
      }
    `);
    expect(output).toContain(CLEAN);
    expect(exitCode).toBe(0);
  });

  test('an aliased JOIN is resolved by its alias too', async () => {
    // Both tables carry an alias and both are filtered in the WHERE clause.
    // Before the fix each one fell back to its own table name and both were
    // reported.
    const { exitCode, output } = await scan(`
      export async function listFlows(sql: any, budgetId: string) {
        return await sql\`
          SELECT f.id, c.name FROM flows f
          INNER JOIN categories c ON c.id = f.category_id
          WHERE f.budget_id = \${budgetId} AND c.budget_id = \${budgetId}
        \`;
      }
    `);
    expect(output).toContain(CLEAN);
    expect(exitCode).toBe(0);
  });

  test('a budget filter written into a JOIN ON clause counts (D-027)', async () => {
    // The ON condition restricts which rows of the JOINED table can be seen,
    // so it is that table's RLS filter just as a WHERE clause would be. Only
    // `stmt.where` used to be consulted, so this correctly scoped query was
    // flagged.
    const { exitCode, output } = await scan(`
      export async function listFlows(sql: any, budgetId: string) {
        return await sql\`
          SELECT f.id, c.name FROM flows f
          INNER JOIN categories c ON c.id = f.category_id AND c.budget_id = \${budgetId}
          WHERE f.budget_id = \${budgetId}
        \`;
      }
    `);
    expect(output).toContain(CLEAN);
    expect(exitCode).toBe(0);
  });

  test('an ON clause is credited ONLY to the table its join attaches', async () => {
    // `flows` is filtered nowhere: the ON predicate names f.budget_id, but in
    // a LEFT JOIN that removes none of the LEFT table's rows, so crediting it
    // to `flows` would be a false negative on a security gate. `categories` is
    // genuinely scoped by the same ON clause and must NOT be reported.
    const { exitCode, output } = await scan(`
      export async function listFlows(sql: any, budgetId: string) {
        return await sql\`
          SELECT f.id, c.name FROM flows f
          LEFT JOIN categories c ON c.budget_id = \${budgetId} AND f.budget_id = \${budgetId}
        \`;
      }
    `);
    expect(output).toContain("Table 'flows' (alias: 'f')");
    expect(output).not.toContain("Table 'categories'");
    expect(exitCode).toBe(1);
  });
});

describe('the scanner still fails on a real RLS bypass', () => {
  test('an ALIASED budget-scoped table with NO budget filter is flagged HIGH', async () => {
    // This is the case the alias fix must not swallow. If this stops failing,
    // the scanner has rotted into a green light and the fix went too far.
    const { exitCode, output } = await scan(`
      export async function findAny(sql: any, id: string) {
        const [row] = await sql\`
          SELECT c.type FROM categories c
          WHERE c.id = \${id}
        \`;
        return row;
      }
    `);
    expect(output).toContain('RLS_BYPASS');
    expect(output).toContain('missing budget_id filter');
    expect(exitCode).toBe(1);
  });

  test('the report names the real alias, not the table name', async () => {
    // The old fallback made every message read `(alias: '<table>')`, which is
    // what made the false positive so hard to read: it named an alias the
    // query did not use.
    const { output } = await scan(`
      export async function findAny(sql: any, id: string) {
        return await sql\`SELECT c.type FROM categories c WHERE c.id = \${id}\`;
      }
    `);
    expect(output).toContain("alias: 'c'");
  });

  test('an UNALIASED budget-scoped table with no budget filter is flagged HIGH', async () => {
    const { exitCode, output } = await scan(`
      export async function findAny(sql: any, id: string) {
        return await sql\`SELECT * FROM categories WHERE id = \${id}\`;
      }
    `);
    expect(output).toContain('RLS_BYPASS');
    expect(exitCode).toBe(1);
  });

  test('string concatenation is still flagged as injection', async () => {
    // A second, independent detector: proves a clean result above means "the
    // scanner ran and found nothing", not "the scanner silently did nothing".
    const { exitCode, output } = await scan(`
      export async function findAny(sql: any, id: string) {
        return await sql\`SELECT * FROM categories WHERE id = '\` + id + \`'\`;
      }
    `);
    expect(exitCode).toBe(1);
    expect(output).toContain('HIGH');
  });
});

describe('suppression comments still work', () => {
  test('row-security-ignore suppresses an RLS finding', async () => {
    const { exitCode, output } = await scan(`
      export async function findAny(sql: any, id: string) {
        // row-security-ignore: fixture for the scanner's own test
        return await sql\`SELECT c.type FROM categories c WHERE c.id = \${id}\`;
      }
    `);
    expect(output).toContain(CLEAN);
    expect(exitCode).toBe(0);
  });
});

/**
 * The support desk tables (migration 148) are user-scoped from day one
 * (support tickets A1 slice plan, decision 8). `support_tickets` and
 * `support_attachments` carry `user_id`; `support_messages` and
 * `support_ticket_events` do not, and are scoped THROUGH their ticket, so the
 * rule credits a statement on a child table that joins the parent and filters
 * its `user_id`, or that carries an `EXISTS (SELECT 1 FROM support_tickets
 * ...user_id = ...)` subquery. Both directions again: a correctly scoped
 * child read must be clean (or every user-side read in the repository would
 * need a suppression comment, the escape hatch this rule exists to avoid),
 * and an unscoped one, or one whose parent subquery forgets `user_id`, must
 * still be HIGH.
 */
describe('user-scoped support tables (migration 148)', () => {
  test('support_tickets without a user_id filter is flagged HIGH', async () => {
    const { exitCode, output } = await scan(`
      export async function findTicket(sql: any, id: string) {
        return await sql\`SELECT t.* FROM support_tickets t WHERE t.id = \${id}\`;
      }
    `);
    expect(output).toContain("Table 'support_tickets' missing user_id filter");
    expect(exitCode).toBe(1);
  });

  test('support_tickets filtered on its own user_id is clean', async () => {
    const { exitCode, output } = await scan(`
      export async function findOwnTicket(sql: any, id: string, pgUserId: string) {
        return await sql\`
          SELECT t.* FROM support_tickets t
          WHERE t.id = \${id} AND t.user_id = \${pgUserId}
        \`;
      }
    `);
    expect(output).toContain(CLEAN);
    expect(exitCode).toBe(0);
  });

  test('support_attachments without a user_id filter is flagged HIGH', async () => {
    const { exitCode, output } = await scan(`
      export async function findAttachment(sql: any, id: string) {
        return await sql\`SELECT a.* FROM support_attachments a WHERE a.id = \${id}\`;
      }
    `);
    expect(output).toContain(
      "Table 'support_attachments' missing user_id filter",
    );
    expect(exitCode).toBe(1);
  });

  test('support_messages read by ticket id alone is flagged, naming the parent', async () => {
    const { exitCode, output } = await scan(`
      export async function listMessages(sql: any, ticketId: string) {
        return await sql\`SELECT m.* FROM support_messages m WHERE m.ticket_id = \${ticketId}\`;
      }
    `);
    expect(output).toContain(
      "Table 'support_messages' missing user_id filter (scoped through 'support_tickets')",
    );
    expect(exitCode).toBe(1);
  });

  test('a user_id OUTSIDE the parent EXISTS does not credit it (code review F4a)', async () => {
    const { exitCode, output } = await scan(`
      export async function leaky(sql: any, ticketId: string, otherId: string) {
        return await sql\`
          SELECT m.* FROM support_messages m
          WHERE EXISTS (SELECT 1 FROM support_tickets t WHERE t.id = m.ticket_id)
            AND EXISTS (SELECT 1 FROM users u WHERE u.user_id = \${otherId})
        \`;
      }
    `);
    expect(output).toContain(
      "Table 'support_messages' missing user_id filter (scoped through 'support_tickets')",
    );
    expect(exitCode).toBe(1);
  });

  test('a user_id in a SQL comment does not credit the parent EXISTS (code review F4b)', async () => {
    const { exitCode, output } = await scan(`
      export async function commented(sql: any, ticketId: string, pgUserId: string) {
        return await sql\`
          SELECT m.* FROM support_messages m
          -- ownership: EXISTS (SELECT 1 FROM support_tickets t WHERE t.user_id = \${pgUserId})
          WHERE EXISTS (SELECT 1 FROM support_tickets t WHERE t.id = m.ticket_id /* t.user_id = x */)
        \`;
      }
    `);
    expect(output).toContain(
      "Table 'support_messages' missing user_id filter (scoped through 'support_tickets')",
    );
    expect(exitCode).toBe(1);
  });

  test('a LEFT JOIN on the parent does not credit the child (code review F4c)', async () => {
    const { exitCode, output } = await scan(`
      export async function leftJoined(sql: any, pgUserId: string) {
        return await sql\`
          SELECT e.* FROM support_ticket_events e
          LEFT JOIN support_tickets t ON t.id = e.ticket_id AND t.user_id = \${pgUserId}
          WHERE e.kind = 'created'
        \`;
      }
    `);
    expect(output).toContain(
      "Table 'support_ticket_events' missing user_id filter (scoped through 'support_tickets')",
    );
    expect(exitCode).toBe(1);
  });

  test('an INNER JOIN on the parent filtered by user_id still credits the child', async () => {
    const { exitCode, output } = await scan(`
      export async function innerJoined(sql: any, pgUserId: string) {
        return await sql\`
          SELECT e.* FROM support_ticket_events e
          JOIN support_tickets t ON t.id = e.ticket_id
          WHERE t.user_id = \${pgUserId}
        \`;
      }
    `);
    expect(output).toContain(CLEAN);
    expect(exitCode).toBe(0);
  });

  test('support_messages scoped by an EXISTS on the ticket with user_id is clean (spec §6)', async () => {
    const { exitCode, output } = await scan(`
      export async function listOwnMessages(sql: any, ticketId: string, pgUserId: string) {
        return await sql\`
          SELECT m.id, m.body FROM support_messages m
          WHERE m.ticket_id = \${ticketId}
            AND m.visibility = 'public'
            AND EXISTS (
              SELECT 1 FROM support_tickets t
              WHERE t.id = m.ticket_id AND t.user_id = \${pgUserId}
            )
          ORDER BY m.created_at
        \`;
      }
    `);
    expect(output).toContain(CLEAN);
    expect(exitCode).toBe(0);
  });

  test('support_ticket_events scoped by joining the ticket and filtering its user_id is clean', async () => {
    const { exitCode, output } = await scan(`
      export async function listOwnEvents(sql: any, pgUserId: string) {
        return await sql\`
          SELECT e.* FROM support_ticket_events e
          INNER JOIN support_tickets t ON t.id = e.ticket_id
          WHERE t.user_id = \${pgUserId}
        \`;
      }
    `);
    expect(output).toContain(CLEAN);
    expect(exitCode).toBe(0);
  });

  test('an EXISTS on the ticket that forgets user_id does NOT count', async () => {
    // The subquery proves the ticket exists, not that it is the caller's.
    const { exitCode, output } = await scan(`
      export async function listMessages(sql: any, ticketId: string) {
        return await sql\`
          SELECT m.* FROM support_messages m
          WHERE EXISTS (SELECT 1 FROM support_tickets t WHERE t.id = m.ticket_id)
        \`;
      }
    `);
    expect(output).toContain("Table 'support_messages' missing user_id filter");
    expect(exitCode).toBe(1);
  });

  test('a JOIN on the ticket without a user_id filter does NOT count', async () => {
    // Joining the parent restricts nothing by itself; the join must carry the
    // ownership predicate. Both tables read as unscoped here.
    const { exitCode, output } = await scan(`
      export async function listEvents(sql: any) {
        return await sql\`
          SELECT e.* FROM support_ticket_events e
          INNER JOIN support_tickets t ON t.id = e.ticket_id
          WHERE e.kind = 'created'
        \`;
      }
    `);
    expect(output).toContain(
      "Table 'support_ticket_events' missing user_id filter",
    );
    expect(output).toContain("Table 'support_tickets' missing user_id filter");
    expect(exitCode).toBe(1);
  });
});
