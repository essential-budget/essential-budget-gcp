/**
 * Unit coverage for the macro repository (canned staff replies, support desk
 * C slice A.2; milestone R2; migration 149).
 *
 * What a stub CAN prove is which statements the repository issues and what
 * they bind, and for this table that is the whole of its row security:
 * `support_macros` has no `user_id` and no budget path, so the ONLY thing
 * standing between a revoked staff member and the team's canned replies is
 * the `EXISTS (SELECT 1 FROM users staff WHERE staff.id = $n AND
 * staff.is_staff)` predicate this file asserts on EVERY statement, the read
 * included. Deleting it from any one statement in the source turns a test
 * below red, and none of the tests can pass by accident: the predicate is
 * asserted against the statement text AND the caller's id is asserted to be
 * one of that statement's bound values.
 *
 * It also proves the two things a naive implementation gets wrong:
 *
 *   - `updated_by` is bound on EVERY write and `created_by` on the insert
 *     (R2), so a macro always names whoever last touched it;
 *   - a patch that carries `category: null` WRITES the null (it makes the
 *     macro global, S4) rather than coalescing it away, which is what a
 *     `COALESCE(${category}, m.category)` would silently do to every "make
 *     this macro global" edit. The `categoryProvided` flag is asserted true
 *     for `null` and false when the key is absent.
 *
 * What a stub CANNOT prove is anything Postgres decides: that the predicate
 * really reads zero rows for a revoked staff member, that the CHECKs refuse
 * an over-long title, that `ON DELETE SET NULL` keeps a departed author's
 * macros. Those are asserted against a real database in
 * `integration-tests/support-macros-api.test.ts` and
 * `integration-tests/support-account-deletion.test.ts`, and nothing here
 * claims them.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createSupportMacroRepository } from '../support-macro.repository';

const STAFF = '33333333-3333-4333-8333-333333333333';
const MACRO = '77777777-7777-4777-8777-777777777777';
const CREATED = new Date('2026-09-06T10:00:00.000Z');
const UPDATED = new Date('2026-09-06T11:30:00.000Z');

interface Captured {
  text: string;
  values: unknown[];
}

/** A `support_macros` row as the repository selects it. */
function row(overrides: Record<string, unknown> = {}) {
  return {
    id: MACRO,
    category: 'bug',
    title: 'Ask for the app version',
    body: 'Could you tell us which version you are on?',
    created_at: CREATED,
    updated_at: UPDATED,
    ...overrides,
  };
}

/**
 * The repository over a tagged-template stub: every statement is captured,
 * and each shape answers the rows the test asked for. An unrecognised
 * statement throws, so a new statement cannot slip in unasserted.
 */
function stubbedRepo(rows: Record<string, unknown[]> = {}) {
  const statements: Captured[] = [];
  const collapse = (q: string) => q.replace(/\s+/g, ' ').trim();
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = collapse(strings.join(' '));
    statements.push({ text, values });
    if (/^SELECT m\.id, m\.category/.test(text)) {
      return Promise.resolve(rows.list ?? []);
    }
    if (/^INSERT INTO support_macros/.test(text)) {
      return Promise.resolve(rows.insert ?? []);
    }
    if (/^UPDATE support_macros/.test(text)) {
      return Promise.resolve(rows.update ?? []);
    }
    if (/^DELETE FROM support_macros/.test(text)) {
      return Promise.resolve(rows.delete ?? []);
    }
    throw new Error(`unexpected statement: ${text}`);
  };
  return {
    statements,
    repo: createSupportMacroRepository({
      transactionClient: fn as unknown as postgres.TransactionSql,
      firebaseUid: 'fb-uid-staff',
    }),
  };
}

/** The one predicate that is this table's entire row security (S5). */
const STAFF_PREDICATE =
  'EXISTS (SELECT 1 FROM users staff WHERE staff.id = ::uuid AND staff.is_staff)';

/** Every statement carries the predicate AND binds the caller's id to it. */
function expectStaffPredicate(captured: Captured) {
  expect(captured.text).toContain(STAFF_PREDICATE);
  expect(captured.values).toContain(STAFF);
}

describe('list (R2)', () => {
  it('reads every macro newest first, under the staff predicate, and maps the row to the wire shape', async () => {
    const { repo, statements } = stubbedRepo({
      list: [row(), row({ id: MACRO.replace(/7/g, '9'), category: null })],
    });

    const macros = await repo.list(STAFF);

    expect(statements).toHaveLength(1);
    const [select] = statements;
    expect(select!.text).toContain('FROM support_macros m');
    expect(select!.text).toContain('ORDER BY m.created_at DESC, m.id DESC');
    expectStaffPredicate(select!);
    // The author columns are staff bookkeeping and never leave the API.
    expect(select!.text).not.toContain('created_by');
    expect(select!.text).not.toContain('updated_by');

    expect(macros).toEqual([
      {
        id: MACRO,
        category: 'bug',
        title: 'Ask for the app version',
        body: 'Could you tell us which version you are on?',
        createdAt: CREATED.toISOString(),
        updatedAt: UPDATED.toISOString(),
      },
      {
        id: MACRO.replace(/7/g, '9'),
        category: null,
        title: 'Ask for the app version',
        body: 'Could you tell us which version you are on?',
        createdAt: CREATED.toISOString(),
        updatedAt: UPDATED.toISOString(),
      },
    ]);
  });

  it('is an empty list when the statement returns nothing (a revoked caller reads zero rows)', async () => {
    const { repo, statements } = stubbedRepo({ list: [] });

    expect(await repo.list(STAFF)).toEqual([]);
    expectStaffPredicate(statements[0]!);
  });
});

describe('create (R2)', () => {
  it('inserts under the staff predicate with the caller as created_by AND updated_by', async () => {
    const { repo, statements } = stubbedRepo({ insert: [row()] });

    const macro = await repo.create(STAFF, {
      category: 'bug',
      title: 'Ask for the app version',
      body: 'Could you tell us which version you are on?',
    });

    expect(statements).toHaveLength(1);
    const [insert] = statements;
    expect(insert!.text).toContain(
      'INSERT INTO support_macros (category, title, body, created_by, updated_by)',
    );
    // INSERT ... SELECT ... WHERE EXISTS: a revoked caller writes no row at
    // all, rather than writing one and failing a later check.
    expect(insert!.text).toContain(
      'SELECT ::text, ::text, ::text, ::uuid, ::uuid WHERE',
    );
    expectStaffPredicate(insert!);
    expect(insert!.values).toEqual([
      'bug',
      'Ask for the app version',
      'Could you tell us which version you are on?',
      STAFF,
      STAFF,
      STAFF,
    ]);
    expect(macro?.id).toBe(MACRO);
  });

  it('an omitted category is bound as null (a global macro, S4)', async () => {
    const { repo, statements } = stubbedRepo({
      insert: [row({ category: null })],
    });

    const macro = await repo.create(STAFF, { title: 'Global', body: 'Hello' });

    expect(statements[0]!.values[0]).toBeNull();
    expect(macro?.category).toBeNull();
  });

  it('is null when the insert writes nothing (the staff flag went away mid-flight)', async () => {
    const { repo } = stubbedRepo({ insert: [] });

    expect(await repo.create(STAFF, { title: 'x', body: 'y' })).toBeNull();
  });
});

describe('patch (R2, S4)', () => {
  it('writes only the fields the patch carries, stamps updated_by, and keeps the staff predicate', async () => {
    const { repo, statements } = stubbedRepo({
      update: [row({ title: 'Renamed' })],
    });

    const macro = await repo.patch(STAFF, MACRO, { title: 'Renamed' });

    expect(statements).toHaveLength(1);
    const [update] = statements;
    expect(update!.text).toContain('UPDATE support_macros m');
    expect(update!.text).toContain('title = COALESCE( ::text, m.title)');
    expect(update!.text).toContain('body = COALESCE( ::text, m.body)');
    expect(update!.text).toContain('updated_by = ::uuid');
    expect(update!.text).toContain('updated_at = now()');
    expect(update!.text).toContain('WHERE m.id = ::uuid');
    expectStaffPredicate(update!);
    // categoryProvided false, category null, title, body null, staff, id, staff
    expect(update!.values).toEqual([
      false,
      null,
      'Renamed',
      null,
      STAFF,
      MACRO,
      STAFF,
    ]);
    expect(macro?.title).toBe('Renamed');
  });

  it('an explicit null category IS written: the flag is true, so the macro becomes global', async () => {
    const { repo, statements } = stubbedRepo({
      update: [row({ category: null })],
    });

    const macro = await repo.patch(STAFF, MACRO, { category: null });

    const [update] = statements;
    expect(update!.text).toContain(
      'category = CASE WHEN ::boolean THEN ::text ELSE m.category END',
    );
    expect(update!.values[0]).toBe(true);
    expect(update!.values[1]).toBeNull();
    expect(macro?.category).toBeNull();
  });

  it('a category member is written with the flag true', async () => {
    const { repo, statements } = stubbedRepo({
      update: [row({ category: 'payment' })],
    });

    await repo.patch(STAFF, MACRO, { category: 'payment' });

    expect(statements[0]!.values[0]).toBe(true);
    expect(statements[0]!.values[1]).toBe('payment');
  });

  it('is null when no row was updated (an unknown id, or a revoked caller)', async () => {
    const { repo } = stubbedRepo({ update: [] });

    expect(await repo.patch(STAFF, MACRO, { body: 'x' })).toBeNull();
  });
});

describe('remove (R2)', () => {
  it('deletes by id under the staff predicate and reports that a row went', async () => {
    const { repo, statements } = stubbedRepo({ delete: [{ id: MACRO }] });

    expect(await repo.remove(STAFF, MACRO)).toBe(true);

    expect(statements).toHaveLength(1);
    const [remove] = statements;
    expect(remove!.text).toContain('DELETE FROM support_macros m');
    expect(remove!.text).toContain('WHERE m.id = ::uuid');
    expect(remove!.text).toContain('RETURNING m.id');
    expectStaffPredicate(remove!);
    expect(remove!.values).toEqual([MACRO, STAFF]);
  });

  it('reports false when no row went (an unknown id, or a revoked caller)', async () => {
    const { repo } = stubbedRepo({ delete: [] });

    expect(await repo.remove(STAFF, MACRO)).toBe(false);
  });
});

describe('the factory', () => {
  it('builds a repository that carries the options it was given', () => {
    const repo = createSupportMacroRepository({ correlationId: 'unit' });

    expect(typeof repo.list).toBe('function');
    expect(typeof repo.create).toBe('function');
    expect(typeof repo.patch).toBe('function');
    expect(typeof repo.remove).toBe('function');
  });
});
