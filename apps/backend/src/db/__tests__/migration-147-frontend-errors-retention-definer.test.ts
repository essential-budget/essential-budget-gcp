/**
 * Migration 147 (defect D-101): `fn_cleanup_old_frontend_errors` becomes a
 * SECURITY DEFINER owned by db_owner so the nightly 90-day sweep deletes under
 * the `db_app` runtime role (the table has row security with no DELETE
 * policy, so a plain function deleted nothing in production).
 *
 * Static assertions over the SQL text, the migration-145 form. The behaviour
 * is proven by `integration-tests/frontend-errors.test.ts` ("under db_app
 * (migration 147)"); this file pins the two things a later "tidy-up" could
 * silently undo without that test going red on a developer machine, where the
 * owner bypasses the policy anyway: the definer hygiene (DEFINER, search_path,
 * owner, REVOKE PUBLIC, guarded GRANT), and that the body is the 001 body, so
 * the cron job's return column and the 90-day window are unchanged.
 */

import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATIONS_DIR = join(import.meta.dir, '../../../migrations');
const FN = 'public.fn_cleanup_old_frontend_errors()';

const read = (file: string) => readFileSync(join(MIGRATIONS_DIR, file), 'utf8');

/** Statements only: comment lines would otherwise match every assertion. */
const statementsOf = (text: string) =>
  text
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');

const statements = statementsOf(
  read('147_frontend_errors_retention_definer.sql'),
);

/** The `$$ ... $$` body of the function's CREATE, whitespace-normalised. */
const bodyOf = (text: string) => {
  const start = text.indexOf(`CREATE OR REPLACE FUNCTION ${FN}`);
  expect(start).toBeGreaterThan(-1);
  const open = text.indexOf('$$', start) + 2;
  const close = text.indexOf('$$', open);
  return text.slice(open, close).replace(/\s+/g, ' ').trim();
};

describe('migration 147: the definer hygiene on fn_cleanup_old_frontend_errors', () => {
  it('re-creates the function as SECURITY DEFINER with search_path pinned, pg_temp last', () => {
    const create = statements.slice(
      statements.indexOf(`CREATE OR REPLACE FUNCTION ${FN}`),
      statements.indexOf('$$'),
    );
    expect(create).toMatch(/RETURNS integer/);
    expect(create).toMatch(/LANGUAGE plpgsql/);
    expect(create).toMatch(/SECURITY DEFINER/);
    expect(create).toMatch(/SET search_path = public, pg_temp/);
  });

  it('hands the function to db_owner and takes EXECUTE from PUBLIC', () => {
    expect(statements).toContain(`ALTER FUNCTION ${FN} OWNER TO db_owner;`);
    expect(statements).toContain(`REVOKE ALL ON FUNCTION ${FN} FROM PUBLIC;`);
  });

  it('grants EXECUTE to db_app inside the pg_roles guard', () => {
    expect(statements).toMatch(
      /IF EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = 'db_app'\)/,
    );
    expect(statements).toContain(`GRANT EXECUTE ON FUNCTION ${FN} TO db_app;`);
  });

  it('says in the function comment why it is a definer', () => {
    const start = statements.indexOf(`COMMENT ON FUNCTION ${FN} IS`);
    const comment = statements.slice(start, statements.indexOf("';", start));
    expect(comment).toMatch(/SECURITY DEFINER/);
    expect(comment).toMatch(/db_app/);
    expect(comment).toMatch(/row security/i);
    expect(comment).toMatch(/D-101/);
  });

  it('never DROPs the function (CREATE OR REPLACE keeps the cron call valid throughout)', () => {
    expect(statements).not.toMatch(/DROP FUNCTION/i);
  });
});

describe('migration 147: the body is the 001 body', () => {
  it('keeps the DELETE, the 90-day window, GET DIAGNOSTICS and the RETURN statement for statement', () => {
    const original = bodyOf(statementsOf(read('001_initial_schema.sql')));
    const replaced = bodyOf(statements);

    expect(replaced).toBe(original);
    expect(replaced).toContain("INTERVAL '90 days'");
    expect(replaced).toContain('GET DIAGNOSTICS deleted_count = ROW_COUNT');
    expect(replaced).toContain('RETURN deleted_count');
  });
});
