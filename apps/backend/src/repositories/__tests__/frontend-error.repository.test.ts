/**
 * Unit coverage for the frontend error repository (in-app error log, slice
 * A.2; requirements R6 to R8; migration 146).
 *
 * What a stub CAN prove is which statements the repository issues and what
 * they bind, and for this table that is most of what could go wrong silently:
 * the insert binds the caller's PostgreSQL id as `user_id`, carries NO
 * `RETURNING` (under the production role `db_app` a RETURNING on this
 * row-secured table fails the insert outright), stores an empty note as NULL
 * and an absent flag as false; the read goes through the SECURITY DEFINER
 * function with the caller's id and the limit unchanged (the function is the
 * one clamp), and maps `created_at` to an ISO string. Removing any one of
 * those from the source turns a test below red.
 *
 * What a stub CANNOT prove is anything Postgres decides: that the policy
 * really hides the rows from `db_app`, that the definer reads past it, that
 * another user's rows never come back, that 0 and 1000 clamp to 1 and 200.
 * Those are asserted against a real database under `SET LOCAL ROLE db_app` in
 * `integration-tests/frontend-errors.test.ts`, and nothing here claims them.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import type { FrontendError } from '@my-eb-app/shared/schemas';
import { createFrontendErrorRepository } from '../frontend-error.repository';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const ROW_ID = '33333333-3333-4333-8333-333333333333';
const CREATED = new Date('2026-08-23T12:34:56.789Z');

interface Captured {
  text: string;
  values: unknown[];
}

function stubbedRepo(listRows: Array<Record<string, unknown>> = []) {
  const statements: Captured[] = [];
  const collapse = (q: string) => q.replace(/\s+/g, ' ').trim();
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = collapse(strings.join(' '));
    statements.push({ text, values });
    if (/^INSERT INTO frontend_errors/.test(text)) {
      return Promise.resolve([]);
    }
    if (/^SELECT \* FROM fn_frontend_errors_for_user/.test(text)) {
      return Promise.resolve(listRows);
    }
    throw new Error(`unexpected statement: ${text}`);
  };
  return {
    statements,
    repo: createFrontendErrorRepository({
      transactionClient: fn as unknown as postgres.TransactionSql,
      firebaseUid: 'fb-uid',
    }),
  };
}

/** The automatic senders' payload: the seven original fields, nothing else. */
const AUTOMATIC: FrontendError = {
  error_name: 'TypeError',
  error_message: "Cannot read properties of undefined (reading 'id')",
  error_stack: 'TypeError: Cannot read properties...\n    at BudgetPage',
  component_stack: 'at BudgetPage\nat App',
  url: 'https://app.example.com/budgets/123',
  user_agent: 'Mozilla/5.0',
  app_version: '1.9.1181',
};

describe('create (R6, D2)', () => {
  it('binds the caller as user_id, every field in column order, and no RETURNING', async () => {
    const { repo, statements } = stubbedRepo();

    await repo.create(PG_USER, {
      ...AUTOMATIC,
      user_note: 'I was saving a budget',
      user_reported: true,
    });

    expect(statements).toHaveLength(1);
    const [insert] = statements;
    expect(insert!.text).toBe(
      'INSERT INTO frontend_errors ( user_id, error_name, error_message, error_stack, component_stack, url, user_agent, app_version, user_note, user_reported ) VALUES ( ::uuid, , , , , , , , , )',
    );
    expect(insert!.text).not.toContain('RETURNING');
    expect(insert!.values).toEqual([
      PG_USER,
      AUTOMATIC.error_name,
      AUTOMATIC.error_message,
      AUTOMATIC.error_stack,
      AUTOMATIC.component_stack,
      AUTOMATIC.url,
      AUTOMATIC.user_agent,
      AUTOMATIC.app_version,
      'I was saving a budget',
      true,
    ]);
  });

  it('stores an automatic payload (no note, no flag) as user_note NULL and user_reported false', async () => {
    const { repo, statements } = stubbedRepo();

    await repo.create(PG_USER, AUTOMATIC);

    const values = statements[0]!.values;
    expect(values[0]).toBe(PG_USER);
    expect(values[8]).toBeNull();
    expect(values[9]).toBe(false);
  });

  it('stores an empty or whitespace note as NULL, and trims a padded one', async () => {
    const blank = stubbedRepo();
    await blank.repo.create(PG_USER, {
      ...AUTOMATIC,
      user_note: '   ',
      user_reported: true,
    });
    expect(blank.statements[0]!.values[8]).toBeNull();
    expect(blank.statements[0]!.values[9]).toBe(true);

    const empty = stubbedRepo();
    await empty.repo.create(PG_USER, { ...AUTOMATIC, user_note: '' });
    expect(empty.statements[0]!.values[8]).toBeNull();

    const nulled = stubbedRepo();
    await nulled.repo.create(PG_USER, { ...AUTOMATIC, user_note: null });
    expect(nulled.statements[0]!.values[8]).toBeNull();

    const padded = stubbedRepo();
    await padded.repo.create(PG_USER, { ...AUTOMATIC, user_note: '  hi  ' });
    expect(padded.statements[0]!.values[8]).toBe('hi');
  });

  it('stores absent optional fields as NULL (the route used || null; kept)', async () => {
    const { repo, statements } = stubbedRepo();

    await repo.create(PG_USER, {
      error_name: 'Error',
      error_message: 'x',
      url: 'https://app.example.com/',
    });

    const values = statements[0]!.values;
    // error_stack, component_stack, user_agent, app_version
    expect(values[3]).toBeNull();
    expect(values[4]).toBeNull();
    expect(values[6]).toBeNull();
    expect(values[7]).toBeNull();
  });
});

describe('listForUser (R8)', () => {
  it("calls the definer with the caller's id and the limit unchanged", async () => {
    const { repo, statements } = stubbedRepo();

    await repo.listForUser(PG_USER, 1000);

    expect(statements).toHaveLength(1);
    const [select] = statements;
    expect(select!.text).toBe(
      'SELECT * FROM fn_frontend_errors_for_user( ::uuid, )',
    );
    // No clamp in the repository: the function clamps (1..200), and that is
    // the one clamp that runs in production.
    expect(select!.values).toEqual([PG_USER, 1000]);
  });

  it('maps a row to the wire record with created_at as an ISO string', async () => {
    const { repo } = stubbedRepo([
      {
        id: ROW_ID,
        error_name: 'TypeError',
        error_message: 'boom',
        error_stack: null,
        component_stack: null,
        url: 'https://app.example.com/x',
        user_agent: null,
        app_version: '1.9.1181',
        user_note: 'saving',
        user_reported: true,
        created_at: CREATED,
      },
    ]);

    const rows = await repo.listForUser(PG_USER, 50);

    expect(rows).toEqual([
      {
        id: ROW_ID,
        error_name: 'TypeError',
        error_message: 'boom',
        error_stack: null,
        component_stack: null,
        url: 'https://app.example.com/x',
        user_agent: null,
        app_version: '1.9.1181',
        user_note: 'saving',
        user_reported: true,
        created_at: '2026-08-23T12:34:56.789Z',
      },
    ]);
  });

  it('returns an empty array when the function returns no rows', async () => {
    const { repo } = stubbedRepo([]);
    expect(await repo.listForUser(PG_USER, 50)).toEqual([]);
  });
});
